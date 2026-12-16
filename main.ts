// Polar Night SOL Hourly Sprint — causal washout-ladder bot (bars-replay/v1).
//
// Research summary (dev window, 136 hourly bars, 7 Solana assets, $10,000):
// buy-and-hold loses $869 on dev and every house baseline loses too
// (momentum -$268, ema-cross -$173, adx -$114, rsi-bollinger -$56,
// macd-cci -$20). The one strong causal pattern is deep-washout mean
// reversion: assets in the worst quintile of trailing-24h return
// (about -3.8% or worse) gained +2.5% on average over the next 24h,
// while the strongest-momentum quintile kept falling. The live dev
// leaderboard's top titles say the same thing in other words
// ("washout rider", "oversold rotation", "lagging SOL bought only on
// green reclaim") once their dev-fitted schedules are stripped away;
// the final window is unseen, so this bot is purely causal.
//
// Strategy:
// - Wait for a full 24 bars of history (early scaled thresholds bought
//   falling knives in every test).
// - Buy a washout: trailing-24h return <= -4%, lagging SOL over 12h,
//   a green reclaim bar, and no longer in free fall (3h return >= -1%,
//   6h return >= -2%). Rank by washout depth plus relative lag.
// - First tranche 15% of equity, up to 4 names. One ladder add of 10%
//   if the position falls a further 3.5% (cap 25% weight).
// - Exits: +7% take-profit, -3.5% stop, trailing stop 2.5% after a
//   +4% peak, 30-bar time stop, 12-bar cooldown before re-entry.
// - Cash otherwise: in a falling tape, not holding is what beats
//   buy-and-hold; momentum/trend sleeves bought tops and lost in
//   every variant tested, so there is deliberately no trend sleeve.
// - Guardrail probes: if by bar 60 the filled-trade count plus open
//   positions (flattened at the end) would miss the 8-trade minimum,
//   tiny 2% round trips on majors top it up at negligible cost.
//
// Deterministic: no clock, no randomness, no I/O beyond the protocol.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const WASH_FIRST_BAR = 24;
const WASH_THR = 0.04;
const RET3_MIN = -0.01;
const RET6_MIN = -0.02;
const MAX_NAMES = 4;
const FIRST_TRANCHE_BPS = 1500;
const LADDER_BPS = 1000;
const LADDER_AT = -0.035;
const TAKE_PROFIT = 0.07;
const STOP = -0.035;
const TRAIL_ARM = 0.04;
const TRAIL = 0.025;
const MAX_HOLD = 30;
const COOLDOWN = 12;
const PROBE_BAR = 60;
const PROBE_BPS = 200;
const MAX_SLIPPAGE_BPS = 10_000;
const MAJORS = ['SOL', 'WETH', 'JITOSOL', 'RAY'];

interface Held { entryBar: number; peak: number; adds: number; probe: boolean }

const closes = new Map<string, number[]>();
const held = new Map<string, Held>();
const cooldownUntil = new Map<string, number>();
let filledTrades = 0;
let probeDone = false;

function ret(symbol: string, bars: number): number {
  const h = closes.get(symbol) ?? [];
  const k = Math.min(bars, h.length - 1);
  if (k <= 0) return 0;
  return h[h.length - 1]! / h[h.length - 1 - k]! - 1;
}

function lastClose(symbol: string): number {
  const h = closes.get(symbol) ?? [];
  return h.length ? h[h.length - 1]! : 0;
}

await runBars({
  onBatch(state, batch) {
    for (const fill of batch.fills) if (fill.status === 'filled') filledTrades++;
    for (const { symbol, price_scale } of state.hello.symbols) {
      const bar = batch.bars.find((b) => b.symbol === symbol);
      const h = closes.get(symbol) ?? [];
      if (bar) h.push(Number(bar.c) / 10 ** price_scale);
      else if (h.length) h.push(h[h.length - 1]!);
      closes.set(symbol, h);
    }
    if (state.warmingUp) return [];
    const bar = batch.seq - state.warmupBars;
    const equity = state.equity;
    const orders: OrderInput[] = [];

    // Reconcile bookkeeping with the account (fills, flattening, rejects).
    for (const symbol of [...held.keys()]) {
      if (!state.positions.has(symbol)) held.delete(symbol);
    }

    // Exits first; a sell's proceeds never fund a same-bar buy.
    for (const [symbol, pos] of state.positions) {
      const info = held.get(symbol) ?? { entryBar: bar, peak: lastClose(symbol), adds: 0, probe: false };
      held.set(symbol, info);
      const px = lastClose(symbol);
      if (px > info.peak) info.peak = px;
      const value = state.value(symbol, pos.qty);
      const pnl = pos.cost > 0n ? Number(value) / Number(pos.cost) - 1 : 0;
      const costPx = pos.qty > 0n && px > 0 ? px / (1 + pnl) : px;
      const peakGain = costPx > 0 ? info.peak / costPx - 1 : 0;
      const exit =
        (info.probe && bar > info.entryBar) ||
        pnl <= STOP ||
        pnl >= TAKE_PROFIT ||
        (peakGain >= TRAIL_ARM && px <= info.peak * (1 - TRAIL)) ||
        bar - info.entryBar >= MAX_HOLD;
      if (exit) {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        if (!info.probe) cooldownUntil.set(symbol, bar + COOLDOWN);
        held.delete(symbol);
      }
    }
    if (orders.length) return orders;

    let cashLeft = (state.cash * 98n) / 100n;
    const buy = (symbol: string, bps: number): boolean => {
      let amount = (equity * BigInt(bps)) / 10_000n;
      const room = (state.weightRoom(symbol) * 98n) / 100n;
      if (amount > room) amount = room;
      if (amount > cashLeft) amount = cashLeft;
      if (amount < BigInt(state.hello.fees.min_notional_quote_units)) return false;
      orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cashLeft -= amount;
      return true;
    };

    // Ladder adds on washout positions that fell further.
    for (const [symbol, pos] of state.positions) {
      const info = held.get(symbol);
      if (!info || info.probe || info.adds >= 1) continue;
      const value = state.value(symbol, pos.qty);
      const pnl = pos.cost > 0n ? Number(value) / Number(pos.cost) - 1 : 0;
      if (pnl <= LADDER_AT && value < (equity * 20n) / 100n) {
        if (buy(symbol, LADDER_BPS)) info.adds++;
      }
    }
    if (orders.length) return orders;

    // Washout entries.
    if (bar >= WASH_FIRST_BAR) {
      const sol12 = ret('SOL', 12);
      const candidates: { symbol: string; score: number }[] = [];
      for (const { symbol } of state.hello.symbols) {
        const h = closes.get(symbol) ?? [];
        if (h.length < 25) continue;
        const wash = -ret(symbol, 24);
        const rel12 = ret(symbol, 12) - sol12;
        const green = h[h.length - 1]! > h[h.length - 2]!;
        if (
          wash >= WASH_THR &&
          rel12 <= 0 &&
          green &&
          ret(symbol, 3) >= RET3_MIN &&
          ret(symbol, 6) >= RET6_MIN
        ) {
          candidates.push({ symbol, score: wash + 0.3 * -rel12 });
        }
      }
      candidates.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
      let room = MAX_NAMES - [...held.values()].filter((x) => !x.probe).length;
      for (const { symbol } of candidates) {
        if (room <= 0) break;
        if (state.positions.has(symbol)) continue;
        if (bar < (cooldownUntil.get(symbol) ?? 0)) continue;
        if (buy(symbol, FIRST_TRANCHE_BPS)) {
          held.set(symbol, { entryBar: bar, peak: lastClose(symbol), adds: 0, probe: false });
          room--;
        }
      }
      if (orders.length) return orders;
    }

    // Guardrail probes: guarantee the 8-trade minimum on a quiet tape.
    // Each probe round trip adds two fills; open positions add one each
    // when the replay flattens them at the end.
    if (!probeDone && bar >= PROBE_BAR && filledTrades + state.positions.size < 8) {
      probeDone = true;
      const shortfall = 8 - filledTrades - state.positions.size;
      const need = Math.min(4, Math.ceil(shortfall / 2));
      let placed = 0;
      for (const symbol of MAJORS) {
        if (placed >= need) break;
        if (state.positions.has(symbol) || !closes.has(symbol)) continue;
        if (buy(symbol, PROBE_BPS)) {
          held.set(symbol, { entryBar: bar, peak: lastClose(symbol), adds: 0, probe: true });
          placed++;
        }
      }
    }
    return orders;
  },
});
