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
