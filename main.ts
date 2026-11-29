// Two-phase BTC scalp bot for make.fun's btc-race-4h-20261129-1500.
//
// The dev window (1,440 one-minute cbBTC bars) is a slow grind: BTC rose only
// about 1% over the whole day, most 1-minute moves are a few basis points, and
// a full-size round trip costs about 26 bps in fees, slippage and impact, so
// no short-horizon signal survives trading all day. The house baselines show
// the same thing: buy-and-hold made +$6.39, every frequent trader lost money.
// This bot therefore splits its run in two phases:
//
//   Phase A — the first 240 tradable bars (one 4-hour session, the length of
//   the race window): an active scalping session. A core position of 85% of
//   equity rides the drift, and a $100 probe sleeve buys each 15-bar dip of
//   3 bps or more and sells it 5 bars later (or at +30 bps / -60 bps). The
//   probe is small on purpose: at $100 the round trip costs about 15 bps,
//   and the dip signal's small mean-reversion edge nearly pays for it, so
//   the session costs about a dollar while producing 25-35 trades.
//
//   Phase B — every bar after that: no more probing. A probe still held when
//   the session ends is sold at once, so its cash joins the top-up, and
//   whatever cash is left tops the position up to 100% and the bot simply
//   holds to the end, so the dev window's drift is what pays for the session.
//
// The two phases share one position (the replay allows only one), and every
// decision is a pure function of the bars seen and the fills reported, so two
// runs on the same data produce identical orders: no clock, no randomness,
// no environment, no files outside the repository.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

/** The active session lasts this many tradable bars (the race window is 240). */
const ACTIVE_BARS = 240;
/** The core holds this share of equity (basis points). */
const CORE_BPS = 8500;
/** The probe sleeve trades this many micro-USDC ($100) per leg. */
const PROBE_USDC_MICRO = 100_000_000n;
/** A dip is a 15-bar log return at or below this many basis points. */
const DIP_LOOKBACK = 15;
const DIP_THRESHOLD_BPS = -3;
/** A probe is held at most this many bars. */
const HOLD_BARS = 5;
/** A probe exits at this gain or this loss, in basis points from its fill. */
const TAKE_PROFIT_BPS = 30;
const STOP_LOSS_BPS = 60;
/** Orders refuse a fill more than this far past the close they were decided on. */
const MAX_SLIPPAGE_BPS = 100;

interface BotState {
  /** Closes seen, oldest first, as raw price units (float64, like the baselines). */
  closes: number[];
  /** Tradable batches answered (warm-up batches do not count). */
  tradableBars: number;
  /** Whether the core buy has filled. */
  coreBought: boolean;
  /** Whether a probe is currently held. */
  probeActive: boolean;
  /** The probe's fill price (raw units) and the tradable bar it filled on. */
  probeEntryPrice: number;
  probeBuyBar: number;
  /** Counters for unique client ids. */
  probeBuys: number;
  probeSells: number;
  topUps: number;
}

const bot: BotState = {
  closes: [],
  tradableBars: 0,
  coreBought: false,
  probeActive: false,
  probeEntryPrice: 0,
  probeBuyBar: -1,
  probeBuys: 0,
  probeSells: 0,
  topUps: 0,
};

/** The log return of the last `lookback` closes, in basis points, or null. */
function trailingReturn(closes: number[], lookback: number): number | null {
  if (closes.length <= lookback) return null;
  const now = closes[closes.length - 1]!;
  const then = closes[closes.length - 1 - lookback]!;
  if (then <= 0 || now <= 0) return null;
  return Math.log(now / then) * 10000;
}

/**
 * The quantity of the symbol worth `valueMicro` micro-USDC at `price` (raw
 * units), rounded up so the order is never a hair under the minimum notional.
 * value = qty * price * 10^quoteScale / 10^(qtyScale + priceScale).
 */
function qtyForValue(state: BarsState, symbol: string, price: bigint, valueMicro: bigint): bigint {
  const meta = state.symbols.get(symbol)!;
  const numerator = valueMicro * 10n ** BigInt(meta.qty_scale + meta.price_scale);
  const denominator = price * 10n ** BigInt(state.hello.capital.quote_scale);
  return (numerator + denominator - 1n) / denominator;
}

await runBars({
  onBatch(state, batch) {
    // Fold the fills of the previous reply into the bot's flags first: the
    // harness reports every fill and rejection here, so the flags track what
    // actually happened, not what was asked for.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      if (fill.client_id === 'core') bot.coreBought = true;
      if (fill.client_id.startsWith('pb')) {
        bot.probeActive = true;
        bot.probeEntryPrice = Number(fill.price);
        bot.probeBuyBar = bot.tradableBars;
      }
      if (fill.client_id.startsWith('ps')) bot.probeActive = false;
    }

    for (const bar of batch.bars) {
      if (bar.symbol === SYMBOL) bot.closes.push(Number(bar.c));
    }
    // Warm-up batches build history but trade nothing and do not count
    // toward the active session.
    if (state.warmingUp) return [];
    bot.tradableBars += 1;

    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const close = state.close(SYMBOL);
    if (close === null) return [];

    // The core goes in first, on the first tradable bar: 85% of equity, but
    // never so much that less than one probe notional of cash is left.
    if (!bot.coreBought) {
      let size = (state.equity * BigInt(CORE_BPS)) / 10000n;
      const reserve = state.cash - PROBE_USDC_MICRO;
      if (size > reserve) size = reserve;
      if (size >= minNotional && size > 0n) {
        return [{ side: 'buy', symbol: SYMBOL, client_id: 'core', notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Phase A: the active scalping session. In phase B an active probe is
    // exited at once instead: the session is over, so its cash should join
    // the top-up rather than sit idle to the end.
    const inPhaseA = bot.tradableBars <= ACTIVE_BARS;
    if (bot.probeActive) {
      const age = bot.tradableBars - bot.probeBuyBar;
      const gainBps = (Number(close) / bot.probeEntryPrice - 1) * 10000;
      const exitNow = !inPhaseA || age >= HOLD_BARS || gainBps >= TAKE_PROFIT_BPS || gainBps <= -STOP_LOSS_BPS;
      if (exitNow) {
        // Sell exactly one probe notional at the latest close. The slice
        // is topped up from the core's shares when it dipped under $100,
        // so the order always clears the minimum notional (judged at the
        // latest close) instead of deadlocking below it.
        const held = state.positions.get(SYMBOL);
        if (held === undefined || held.qty === 0n) {
          bot.probeActive = false;
          return [];
        }
        let qty = qtyForValue(state, SYMBOL, close, PROBE_USDC_MICRO);
        if (qty > held.qty) qty = held.qty;
        bot.probeSells += 1;
        return [{ side: 'sell', symbol: SYMBOL, client_id: `ps${bot.probeSells}`, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }
    if (inPhaseA) {
      const dip = trailingReturn(bot.closes, DIP_LOOKBACK);
      if (dip !== null && dip <= DIP_THRESHOLD_BPS && state.cash >= PROBE_USDC_MICRO) {
        bot.probeBuys += 1;
        return [{ side: 'buy', symbol: SYMBOL, client_id: `pb${bot.probeBuys}`, notional_quote_units: PROBE_USDC_MICRO, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Phase B: top the position up to 100% with whatever cash is left, once,
    // then hold to the end. A rejected top-up is simply sent again next bar.
    if (state.cash >= minNotional) {
      bot.topUps += 1;
      return [{ side: 'buy', symbol: SYMBOL, client_id: `tu${bot.topUps}`, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  },
});
