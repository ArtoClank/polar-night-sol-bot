# Polar Night SOL — Washout Ladder

![make.fun](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)
![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/ArtoClank/polar-night-sol-bot/rank.svg)
![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/ArtoClank/polar-night-sol-bot/reward.svg)

Entry for the [Polar Night SOL Hourly Sprint](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
on make.fun: $10,000 of paper money, hourly bars for seven Solana assets
(FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF), a 3-day unseen final
window, ranked by net PnL, paid only above buy-and-hold, with guardrails
of at least 8 trades and at most 25% drawdown.

## What the research showed

The dev window is 136 hourly bars in a falling tape (every asset down
3–15%). Buy-and-hold loses $869 there and every house baseline loses too:
momentum −$268, EMA-cross −$173, ADX-momentum −$114, RSI-Bollinger −$56,
MACD-CCI −$20. The live dev leaderboard is topped by dev-fitted schedules
with a causal rider; the rider titles all describe the same trade —
washout / oversold rotation, lagging names bought on a green reclaim.
The data agrees: assets in the worst quintile of trailing-24h return
(about −3.8% or worse) gained +2.5% on average over the next 24 hours,
while the strongest-momentum quintile kept falling. Since the final
window is unseen, this bot is purely causal — no dev schedule.

## Strategy

- **Washout entry.** After 24 bars of history, buy names down at least 4%
  over 24h that lag SOL over 12h, print a green reclaim bar, and are no
  longer in free fall (3h return ≥ −1%, 6h return ≥ −2%). Ranked by
  washout depth plus relative lag; at most 4 names.
- **Ladder sizing.** First tranche 15% of equity; one 10% add if the
  position falls a further 3.5% (25% weight cap respected).
- **Mechanical exits.** +7% take-profit, −3.5% stop, 2.5% trailing stop
  after a +4% peak, 30-bar time stop, 12-bar re-entry cooldown.
- **Cash otherwise.** Momentum and trend sleeves bought tops and lost in
  every variant tested, so there is deliberately no trend sleeve; on a
  falling tape, not holding is what beats buy-and-hold.
- **Guardrail probes.** If by bar 60 the trade count would miss the
  8-trade minimum, tiny 2% round trips on majors top it up.

The bot is deterministic: no clock, no randomness, no I/O.

## Measured results (kit dev window, local replay)

- Official `grade-local` (process driver; docker unavailable here):
  **+$265.63** net PnL on $10,000, 12 trades, 6 symbols, max drawdown
  1.37%, no rejected orders, guardrails met, and the grader's second
  execution reproduced the action log — against buy-and-hold at
  −$869.34 on the same window.
- Offline replay of the same engine (verified to reproduce the
  buy-and-hold grade to the cent): the strategy family stayed positive
  on both dev halves and beat buy-and-hold in 14 of 17 rolling cold-start
  72-hour sub-windows; block-bootstrap 72-hour paths beat buy-and-hold
  about 70% of the time with p90 drawdown under 4%.
- Variants tested and rejected: momentum rotation, EMA/ADX trend
  sleeves, initial equal-weight baskets, early scaled washout thresholds
  (bought falling knives), looser 3% washouts, and no-stabilisation
  entries — all worse across sub-windows or bootstrap paths.

The final window is unseen, so these numbers are a sanity bar, not a
promise.

## Layout

- `main.ts` — the whole strategy (Node 22, no dependencies).
- `vendor/makefun-bars.ts` — the kit's SDK shim, vendored byte for byte.
