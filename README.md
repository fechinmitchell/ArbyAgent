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

## Simulate

The Simulate tab replays real prices and compares three sets of bets:

- **Every one found**: each game with an arb, once, however much money it would take.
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
| `arby-frontend/src/core/feed.js` | Reads exchange prices from The Odds API |
| `arby-frontend/src/core/practice.js` | Made-up prices for practice mode |
| `arby-frontend/src/core/store.js` | Pretend money and saved settings |
| `arby-frontend/src/core/simulate.js` | Replays saved prices for the Simulate tab |
| `arby-frontend/src/core/history.js` | Downloads past prices and works out the cost |
| `arby-frontend/src/core/records.js` | Saves price checks on the device |
| `arby-frontend/src/views/` | The screens |

## How it decides

- An arb is either a bet on a result at one exchange and against it at another, or a bet on every result across at
  least two exchanges. The profit shown is the worst case after commission, rounded down.
- Tapping yes fetches the price again. If it got worse, nothing is placed and you're asked again.
- Pretend money is tied up until three hours after kick-off, as it would be for real.
- Left out: started games, prices over three minutes old, football without a draw price, and margins over 10%,
  which are nearly always wrong prices.
- Only football and NBA. Exchanges can settle tennis retirements, hockey overtime and NFL ties differently.

## What it assumes

Commission (Betfair 5%, Matchbook 2%, Smarkets 2%) and the €2 minimum bet are starting values. Check your own
accounts and change them in Settings. The app also treats your money as one pot. For real, it would have to be split
between the exchanges in advance.
