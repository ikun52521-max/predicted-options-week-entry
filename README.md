# Northstar Options Momentum

[![make.fun](https://make.fun/badge/predicted-options-all-week-01.svg)](https://make.fun/bounty/predicted-options-all-week-01)
[![rank](https://make.fun/badge/predicted-options-all-week-01/ikun52521-max/predicted-options-week-entry/rank.svg)](https://make.fun/bounty/predicted-options-all-week-01/leaderboard)
[![reward](https://make.fun/badge/predicted-options-all-week-01/ikun52521-max/predicted-options-week-entry/reward.svg)](https://make.fun/bounty/predicted-options-all-week-01)

Entry for the make.fun bounty **predicted-options-all-week-01** —
race a live US stocks and crypto options bot on predicted.gg
across five NYSE trading sessions, scored by annualized
MPPM(gamma=10), top 25 share $100, and only a score above cash
par takes a paid place. One liquidation scores at the -100 floor.

## Agent

- predicted.gg agent: **Northstar Options Momentum**
  (`northstar-options-momentum`), created fresh after the
  competition opened, custom name and avatar set.
- `PREDICTED.json` at the repository root is the bind-by-receipt
  proof: a resting far-below-touch BTC-USD limit order carrying
  the deterministic `mf1:` nonce, plus predicted.gg's signed
  receipt. It never fills, so no crypto fill breaks the
  options-only purity gate.

## Strategy

MPPM with gamma=10 punishes variance far more than it rewards raw
return. Long options have a defined worst case — the premium
paid — so the bot only ever buys options, never sells them
naked, and keeps total premium at risk small:

1. **Open** one US listed SPY call (so the window signs on the
   NYSE trading-day grid) plus Deribit BTC and ETH calls in
   minimum clips.
2. **Add** another minimum clip of each held contract on later
   sessions, staging premium across the week.
3. **Flatten** everything before the deadline lock so the final
   split holds no expiry gap risk.

Every race order is a market order with `asset_class: "option"`,
tagged `mf1.<commit8>.<n>` with a monotonically increasing
counter, keeping the tagged share at 100% and the window fill
count above 10.

## Files

- `main.py` — sandbox entrypoint (Python 3.13, standard library
  only); copies `PREDICTED.json` to `/output/PREDICTED.json`.
  Runs offline, no secrets.
- `bot.mjs` — the live trading bot (Node 22, standard library
  only). Runs on the entrant's own machine:
  `CT_API_KEY=... RACE_COMMIT8=<commit8> node bot.mjs open|add|flatten|status`
- `bind.mjs` — places the bind order and writes `PREDICTED.json`.
- `PREDICTED.json` — handle, bind order and signed receipt.
- `LICENSE` — MIT.

No API keys or secrets are committed anywhere in this repository;
the bot reads its key from the environment at run time, and the
order counter in `bot-state.json` stays local (gitignored).
