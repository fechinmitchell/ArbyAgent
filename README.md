# Arby Agent

A phone app that compares Betfair, Matchbook and Smarkets, finds games where betting both ways makes a profit
whoever wins, and shows the exact stakes after commission. You tap yes or no.

**Bets are pretend.** The app has no way to place a real bet or spend money.

## Use it

It opens in practice mode with made-up teams and prices. For real prices, get a free key from
[The Odds API](https://the-odds-api.com/) and paste it into Settings. The key and your bets are kept in your browser,
and the key is sent only to The Odds API.

Vercel publishes `master` at [arby-agent.vercel.app](https://arby-agent.vercel.app). On an iPhone, open it in Safari and
choose **Share > Add to Home Screen**.

## What it checks

Every league in season at The Odds API, in football, basketball, American football, tennis, ice hockey, rugby, handball,
MMA, boxing, Aussie rules, cricket, baseball and lacrosse. It looks at who wins and, where the sites settle them the
same way, over/unders and handicaps. Tournament winners, politics and player bets are left out.

One league and one kind of bet costs 1 credit for ten sites, so a free key can't check everything every time. Each check takes the
next 3 in turn, starting with whatever was checked longest ago. Looking up what is on is free. In **Simulate**,
**Check every sport at once** shows what a full check would cost before running it. In **Settings > Games to check** you
can pick leagues yourself.

### When two sites settle a bet differently

An arb needs both sites to pay out on the same results. `src/core/rules.js` lists which sites are known to agree for each
sport, from Betfair's and Smarkets' own rules pages (read 27 December 2026). Matchbook's rules page couldn't be read, so
it is only used where an unusual finish can't matter, such as football and basketball. Pairs that may settle differently,
such as tennis at a bookmaker, or any cricket or baseball, never count as arbs. Simulate shows how many there were.

### Which sites

Three exchanges and twelve bookmakers. All are licensed to take bets from people in Ireland:

| Sites | Cost |
| --- | --- |
| Betfair, Matchbook, Smarkets, Paddy Power, BoyleSports, Ladbrokes, William Hill, Betway, Unibet, 888sport | 1 credit for a league and a kind of bet |
| The same, plus Betfair Sportsbook, Sky Bet, BetVictor, Coral and LiveScore Bet | 2 credits, because The Odds API charges in tens |

Choose between them in **Simulate > Today**. Everything else, including the Find tab and automatic checks, uses the first
ten. Bookmakers are used in the Simulate tab only, under **With bookmakers**, because they can limit or close accounts
that arb. The feed's prices are for their UK sites, so Irish prices may differ.

Since 1 July 2026 a betting site needs a licence from the Gambling Regulatory Authority of Ireland (GRAI) to take bets
from Ireland. Checked on 28 December 2026 against published copies of the
[GRAI register](https://www.grai.ie/register), because the register itself couldn't be opened from here. Betfair, Sky Bet,
Coral and LiveScore Bet also say on their own sites that they take customers in the Republic of Ireland. BetVictor's and
Matchbook's own terms couldn't be read. Licences change, so check before opening an account.

Left out of the feed's other sites:

- No Irish licence found: Betfred (paused in Ireland since June 2026), LeoVegas (closed its Irish sportsbook), 1xBet
  (applying), Casumo, Grosvenor, Virgin Bet, Betano, Pinnacle, Marathonbet and the rest.
- Versions for another country, such as NetBet France, bwin Germany and Interwetten Germany, even though those companies
  have an Irish licence.
- bet365, which has an Irish licence, but the feed only carries its Australian site.

## Simulate

The Simulate tab replays real prices and compares three sets of bets:

- **Every one found**: each bet with an arb, once, with a bigger stake than yours where the smallest bet allowed needs it.
- **Realistic**: in the order they appeared, within your money, stake and daily limit. Money is tied up until each game
  ends, and arbs that had gone by the next check are left out.
- **Best priced**: the highest profit percentages within the same limits, picked with hindsight.

It starts at €10 in total, €10 a bet and 5 bets a day. Change these on the screen. The prices come from:

- **Today** and **My checks** use the price checks made on this device. They work with a free key.
- **Past days** downloads one snapshot an hour, 9am to 10pm, from The Odds API's historical prices. That needs a paid
  plan and costs 10 credits per league per hour, so a week of three leagues is about 2,900. Changing the money or fees
  afterwards costs nothing.
- **Example** is made up, to show the screen.

It can't show whether both bets would have been accepted. The nearest it gets is saying whether each arb was still
there at the next check.

## Price history

Every real check is saved on the device with all its prices, for 180 days. **My checks** can download it as a CSV
file and load one back in. The Odds API's terms allow keeping the data but not republishing it, so don't commit these
files to this public repository.

### Test script

`npm run try -- prices.csv` replays downloaded checks from the command line, for free. It lists any arbs, the stake each
needs, what was left out and the closest misses. It also works every bet out a second way, and says if Arby's answer
differs.

With an odds key in `ODDS_API_KEY`, `npm run try -- --live` says what fresh prices would cost, and adding `--spend 14`
gets them for 14 credits at most. A run never spends more than 40 credits and always leaves 100. Fresh prices are saved
outside this repository. The script never prints the key.

### Automatic checks

These are off until the Vercel project has all three of these. Then redeploy.

1. **Storage > Create > Blob**, with private access, connected to this project.
2. An environment variable `ODDS_API_KEY`, the same key as in the app's Settings.
3. An environment variable `CRON_SECRET`, any long random password.

They take the same turns, 3 credits a time, at about 12:00, 13:00, 18:00 and 19:00 UTC, which
uses up to 372 of the 500 free credits a month. On a bigger Odds API plan they check more by themselves,
up to three quarters of the plan's credits a month. Pairs an hour apart look at the same leagues, to show whether an arb was still there. The app picks
them up when you open Simulate.

### What a stranger can do

The page is public, but it holds no keys. A visitor gets their own empty copy and would need their own odds key, so they
can't spend your credits. The saved prices and phone alerts need your odds key, and starting a check needs `CRON_SECRET`.
Both are refused if `CRON_SECRET` is under 16 characters or if `ODDS_API_KEY` is the old one from this repository's
history. The site asks search engines not to list it, and only lets the page talk to itself, The Odds API and the font it
uses.

### Phone alerts

Once automatic checks are on, **Settings > Phone alerts** sends a message when one finds an exchange arb. Nothing extra
needs setting up: the signing keys are made on first use and kept in the private Blob store. On an iPhone, open the app
from the Home Screen first, because Safari only allows alerts there. With four checks a day, most arbs will come and go
between checks.

## Develop

```
cd arby-frontend
npm install
npm run dev
npm test
npm run build
```

| Path | What it does |
| --- | --- |
| `arby-frontend/src/core/arb.js` | Finds arbs, works out stakes, settles profit after commission |
| `arby-frontend/src/core/safety.js` | The checks before a bet, the order to place it in, and closing off |
| `arby-frontend/src/core/feed.js` | Reads exchange prices from The Odds API |
| `arby-frontend/src/core/market.js` | The kinds of bet, and what to call them |
| `arby-frontend/src/core/rules.js` | Which sites settle each sport the same way |
| `arby-frontend/src/core/coverage.js` | What there is to check, and whose turn it is |
| `arby-frontend/src/core/practice.js` | Made-up prices for practice mode |
| `arby-frontend/src/core/store.js` | Pretend money and saved settings |
| `arby-frontend/src/core/simulate.js` | Replays saved prices for the Simulate tab |
| `arby-frontend/src/core/history.js` | Downloads past prices and works out the cost |
| `arby-frontend/src/core/records.js` | Saves price checks on the device |
| `arby-frontend/src/core/csv.js` | Turns saved prices into a CSV file and back |
| `arby-frontend/api/`, `arby-frontend/server/` | Automatic checks and phone alerts, run by Vercel |
| `arby-frontend/src/views/` | The screens |

## How it decides

- An arb is either a bet on a result at one exchange and against it at another, or a bet on every result across at
  least two exchanges. The profit shown is the worst case after commission, rounded down.
- Pretend money is tied up until three hours after kick-off, as it would be for real.
- Left out: started games, prices over three minutes old, football without a draw price, and margins over 10%,
  which are nearly always wrong prices.
- Over/under lines that can tie, such as 3 goals, are left out because the stakes come back.
- Prices with a draw are never mixed with prices without one.

## Safety checks

An arb is only safe once every bet in it is accepted. `src/core/safety.js` handles the gap in between.

**Before a bet.** Tapping yes gets the prices again, for 1 credit, and repeats every check: still an arb after fees, enough
money available on each side, sites that settle it the same way, and a margin that isn't too good to be true. If the feed
doesn't say how much is available, Arby leaves it. There must also be a price to close off whatever is placed first.

**While betting.** The bet with the least money behind it goes first, and each one waits for the one before. If one is
refused, Arby places the opposite bet at the same site for whatever was accepted, which fixes a small loss.

**Overall.** Both sides together are at most €10, and you can never be more than €5 down. To keep that true even if a
close-off fails as well, whatever is placed before the last bet can't risk more than what is left of the €5. So Arby stops
once less than the smallest bet is left, which can be at about €3 down. Both limits are in **Settings > Money and fees**.

In practice mode, **Last bet refused** shows this happening, with a price move made large on purpose. With real prices the
bets are still pretend and always count as accepted, because nothing in the feed says whether a site would refuse.

Not covered: a site cancelling an accepted bet later, for example because its price was a mistake.

## What it assumes

Commission (Betfair 5%, Matchbook 2%, Smarkets 2%) and the €2 minimum bet are starting values. Check your own
accounts and change them in Settings. The app also treats your money as one pot. For real, it would have to be split
between the exchanges in advance.
