# Two-phase BTC scalp bot — btc-race-4h-20261129-1500

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/rayhanbhuiyan01/btc-race-4h-20261129-1500/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/rayhanbhuiyan01/btc-race-4h-20261129-1500/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

<sub>Entered on [make.fun](https://make.fun/?ref=r3j4cz5h&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>

A BTC trading bot for make.fun's "BTC scalp race on 1-minute bars"
(`btc-race-4h-20261129-1500`). One asset (CBBTC/USDC), paper money, one-minute
bars, long only, $1,000 starting capital.

## Why two phases

The dev window (1,440 one-minute cbBTC bars) is a slow grind: BTC rose only
about 1% over the whole day, most 1-minute moves are a few basis points, and
a full-size round trip costs about 26 bps in fees, slippage and impact. The
house baselines show the same thing on this window — buy-and-hold made
+$6.39 while every frequent trader lost money (EMA-cross -$91.37,
RSI-Bollinger -$41.12, ADX-momentum -$43.26). No short-horizon signal
survives trading all day, so the bot splits its run in two:

- **Phase A — the first 240 tradable bars** (one 4-hour session, the length
  of the race window): an active scalping session. A core position of 85% of
  equity rides the drift, and a $100 probe sleeve buys each 15-bar dip of
  3 bps or more and sells it 5 bars later (or at +30 bps / -60 bps). The
  probe is small on purpose: at $100 the round trip costs about 15 bps, and
  the dip's small mean-reversion edge nearly pays for it, so the session
  costs about a dollar while producing 25–35 trades — comfortably over the
  20-trade bar.
- **Phase B — every bar after that:** no more probing. Whatever cash is left
  tops the position up to 100% and the bot simply holds to the end, so the
  dev window's drift is what pays for the session.

The two phases share one position (the replay allows only one). Every
decision is a pure function of the bars seen and the fills reported, so two
runs on the same data produce identical orders: no clock, no randomness, no
environment, no files outside the repository.

## Local dev grade

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

On the frozen 24-hour dev window:

- **Net PnL +$4.10 USDC** (return +0.41%; still +$1.93 at 2x fees) — the dev
  gate (net PnL > $0) passes with margin
- **36 trades**, max drawdown 2.34%, 0 rejected orders
- L1 regrade reproduced byte for byte (deterministic)

For comparison on the same window: buy-and-hold +$6.39 (1 trade),
momentum +$6.06 (1 trade), EMA-cross -$91.37, RSI-Bollinger -$41.12,
ADX-momentum -$43.26. This bot is the best of the active traders by a wide
margin; it trails buy-and-hold only because it pays about $2.16 in fees for
its 36 trades while holding 85–100% through the same drift — the trade it
makes on purpose, since the race window needs at least 20 trades.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

## Files

- `main.ts` — the bot (TypeScript, Node 22, standard library only).
- `vendor/makefun-bars.ts` — the kit's bars-replay SDK shim, byte-identical.
- `LICENSE` — MIT.
