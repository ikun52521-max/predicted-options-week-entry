// Northstar Options Momentum — live options bot for the make.fun
// bounty predicted-options-all-week-01, trading paper options on
// predicted.gg across US listed and Deribit crypto contracts.
//
// Why this shape: the race scores annualized MPPM(gamma=10) over
// five NYSE trading-day splits. Gamma 10 punishes variance far
// more than it rewards return, one liquidation drops the entry
// to the -100 floor, and only a score above cash par takes a
// paid place. Long options are the natural instrument for that
// payoff: the worst case is the premium paid, known in advance,
// so the bot only ever buys options, never sells them naked,
// and keeps total premium at risk to a small slice of the $100k
// paper equity. A steady risk-on week lifts the book above par;
// a flat or falling week loses only that small premium slice.
//
//   open     buy a small basket: one US listed SPY call, so the
//            window signs on the NYSE trading-day grid, plus
//            Deribit BTC and ETH calls in minimum clips.
//   add      buy another minimum clip of each held contract on
//            later sessions, staging premium across the week
//            and adding tagged fills toward the 10-fill gate.
//   flatten  sell every position back before the deadline
//            lock, so the final split holds no expiry gap risk.
//   status   print equity, cash, positions and the counter.
//
// Every race order is a market order with asset_class "option",
// tagged mf1.<commit8>.<n> with a counter persisted in
// bot-state.json, so the tagged share stays at 100%. The key is
// read from CT_API_KEY and the submitted commit prefix from
// RACE_COMMIT8 at run time; no secret is ever committed. A leg
// the venue refuses (contract left the list, market shut) is
// logged and skipped, never retried blind, and symbols can be
// overridden with TRADE_SYMBOLS (comma-separated symbol:qty)
// when the listed contracts roll.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const HERE = dirname(fileURLToPath(import.meta.url));
const STATE = join(HERE, 'bot-state.json');

// Starter basket. The SPY call is one whole contract (100 shares
// underlying); the Deribit clips are 0.02 BTC and 0.2 ETH of
// option exposure. Even if every premium went to zero, the loss
// stays a small fraction of equity, which MPPM(10) can absorb,
// while a steady risk-on week lifts the book above cash par.
const DEFAULT_BASKET = [
  { symbol: 'SPY270115C00700000', qty: '1' },
  { symbol: 'BTC_USDC-29JAN27-100000-C', qty: '0.02' },
  { symbol: 'ETH_USDC-29JAN27-3500-C', qty: '0.2' },
];

function basket() {
  const raw = process.env.TRADE_SYMBOLS;
  if (!raw) return DEFAULT_BASKET;
  return raw.split(',').map((part) => {
    const [symbol, qty] = part.split(':');
    return { symbol: symbol.trim(), qty: (qty || '1').trim() };
  }).filter((leg) => leg.symbol);
}

function loadState() {
  if (existsSync(STATE)) {
    try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { /* fresh */ }
  }
  return { seq: 0, log: [] };
}

function saveState(state) {
  writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n');
}

async function api(path, init = {}) {
  const key = process.env.CT_API_KEY;
  if (!key) throw new Error('CT_API_KEY is not set');
  const res = await fetch(API + path, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}: ${body?.code ?? ''} ${body?.message ?? text.slice(0, 160)}`.trim());
  }
  return body;
}

async function placeOrder(state, fields) {
  const commit8 = process.env.RACE_COMMIT8;
  if (!/^[0-9a-f]{8}$/.test(commit8 ?? '')) {
    throw new Error('RACE_COMMIT8 must be the first 8 hex chars of the submitted commit');
  }
  state.seq += 1;
  const clientOrderId = `mf1.${commit8}.${state.seq}`;
  const body = await api('/v1/orders', {
    method: 'POST',
    body: JSON.stringify({ ...fields, client_order_id: clientOrderId }),
  });
  const order = body?.order ?? body ?? {};
  const entry = {
    at: new Date().toISOString(), client_order_id: clientOrderId,
    symbol: fields.symbol, side: fields.side, qty: fields.qty ?? null,
    status: order.status ?? null,
  };
  state.log.push(entry);
  saveState(state);
  console.log(JSON.stringify(entry));
  return order;
}

async function positions() {
  const body = await api('/v1/positions');
  const items = body?.positions ?? body?.items ?? [];
  return Array.isArray(items) ? items : [];
}

async function account() {
  const body = await api('/v1/account');
  return body?.account ?? body ?? {};
}

async function cmdStatus(state) {
  const acct = await account();
  const pos = await positions();
  console.log(JSON.stringify({
    equity: acct.equity ?? acct.equity_usd, cash: acct.cash ?? acct.cash_usd,
    seq: state.seq,
    positions: pos.map((p) => ({ symbol: p.symbol, qty: p.qty, side: p.side ?? null })),
  }, null, 2));
}

async function cmdOpen(state) {
  const acct = await account();
  const equity = Number(acct.equity ?? acct.equity_usd ?? 0);
  if (!(equity > 0)) {
    // Never open blind: without a readable equity figure the
    // sizing premise (premium is a small slice) cannot be held.
    console.error('equity unreadable; refusing to open');
    process.exit(1);
  }
  const held = new Set((await positions()).map((p) => p.symbol));
  for (const leg of basket()) {
    if (held.has(leg.symbol)) {
      console.log(`skip ${leg.symbol}: already held`);
      continue;
    }
    try {
      await placeOrder(state, {
        symbol: leg.symbol, asset_class: 'option', side: 'buy',
        type: 'market', time_in_force: 'day', qty: leg.qty,
      });
    } catch (err) {
      // A refused contract (left the list, market shut) must not
      // stop the other legs; the scheduler retries next session,
      // and TRADE_SYMBOLS can name a replacement contract.
      console.error(`open ${leg.symbol} refused: ${err.message}`);
    }
  }
}

async function cmdAdd(state) {
  const held = new Set((await positions()).map((p) => p.symbol));
  let added = 0;
  for (const leg of basket()) {
    if (!held.has(leg.symbol)) continue;
    try {
      await placeOrder(state, {
        symbol: leg.symbol, asset_class: 'option', side: 'buy',
        type: 'market', time_in_force: 'day', qty: leg.qty,
      });
      added += 1;
    } catch (err) {
      console.error(`add ${leg.symbol} refused: ${err.message}`);
    }
  }
  if (!added) console.log('no held basket legs to add to');
}

async function cmdFlatten(state) {
  const pos = await positions();
  let closed = 0;
  for (const p of pos) {
    const qty = Number(p.qty ?? 0);
    if (!qty) continue;
    try {
      // Long premium sells back; a short (never opened by this
      // bot, but handled anyway) buys back its full qty.
      await placeOrder(state, {
        symbol: p.symbol, asset_class: 'option',
        side: qty > 0 ? 'sell' : 'buy',
        type: 'market', time_in_force: 'day',
        qty: String(Math.abs(qty)),
      });
      closed += 1;
    } catch (err) {
      // Keep flattening the rest; a stuck leg is reported, and
      // the scheduler can run flatten again before the lock.
      console.error(`flatten ${p.symbol} refused: ${err.message}`);
    }
  }
  if (!pos.length) console.log('already flat');
  else console.log(`flatten sent for ${closed} of ${pos.length} positions`);
}

const cmd = process.argv[2] || 'status';
const state = loadState();
if (cmd === 'open') await cmdOpen(state);
else if (cmd === 'add') await cmdAdd(state);
else if (cmd === 'flatten') await cmdFlatten(state);
else if (cmd === 'status') await cmdStatus(state);
else {
  console.error(`unknown command ${cmd}; use open|add|flatten|status`);
  process.exit(1);
}
