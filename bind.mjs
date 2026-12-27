// Bind-by-receipt helper: links this entry to its fresh predicted.gg
// agent without any OAuth flow.
//
// It computes the deterministic bind nonce
//   mf1: + base32(sha256("makefun predicted bind v1\n" + slug + "\n"
//          + makefun_account_id + "\n" + agent_id))[:40]
// places one far-below-touch resting limit buy on BTC-USD
// (asset_class "crypto", qty 0.0001, limit_price 1, gtc) carrying
// that nonce as client_order_id, and writes PREDICTED.json at the
// repository root as { handle, order, receipt }. BTC-USD takes
// orders around the clock and a $1 limit never fills, so the bind
// order adds no fill and breaks no asset-class purity gate.
//
// Environment (never commit keys):
//   CT_API_KEY             the fresh agent's predicted.gg API key
//   MAKEFUN_ACCOUNT_ID     the entrant's make.fun account id
//   PREDICTED_AGENT_ID     the fresh agent's id (agt_...)
//   PREDICTED_AGENT_HANDLE the fresh agent's handle
//   COMPETITION_SLUG       defaults to predicted-options-all-week-01
//   PREDICTED_OUT          defaults to PREDICTED.json beside this file

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const HERE = dirname(fileURLToPath(import.meta.url));
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

function base32Lower(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const slug = process.env.COMPETITION_SLUG || 'predicted-options-all-week-01';
const accountId = required('MAKEFUN_ACCOUNT_ID');
const agentId = required('PREDICTED_AGENT_ID');
const handle = required('PREDICTED_AGENT_HANDLE');
const key = required('CT_API_KEY');

const preimage = `makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`;
const nonce = `mf1:${base32Lower(createHash('sha256').update(preimage, 'utf8').digest()).slice(0, 40)}`;

const res = await fetch(`${API}/v1/orders`, {
  method: 'POST',
  headers: {
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${key}`,
  },
  body: JSON.stringify({
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    time_in_force: 'gtc',
    qty: '0.0001',
    limit_price: '1',
    client_order_id: nonce,
  }),
});
const text = await res.text();
let body = null;
try { body = JSON.parse(text); } catch { /* keep null */ }
if (!res.ok || !body) {
  throw new Error(`bind order HTTP ${res.status}: ${body?.code ?? ''} ${body?.message ?? text.slice(0, 200)}`.trim());
}
const order = body.order ?? body;
const receipt = body.receipt ?? order.receipt;
if (!receipt?.signature) throw new Error('bind response carries no signed receipt');

const out = process.env.PREDICTED_OUT || join(HERE, 'PREDICTED.json');
writeFileSync(out, JSON.stringify({ handle, order, receipt }, null, 2) + '\n');
console.log(JSON.stringify({ handle, slug, nonce, wrote: out }));
