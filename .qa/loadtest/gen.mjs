#!/usr/bin/env node
// Closed-loop load generator for the Exposing stack. No dependencies: global fetch only.
//
//   node gen.mjs --base https://api.exposing.online/api --seats seats.json --anchor 123 \
//        --mix mixed --conc 10,25,50,100 --dur 20 --label api-mixed
//
// Each stage holds N workers open for --dur seconds, every worker issuing requests
// back to back. That is a closed loop: when the server slows down the throughput
// falls with it, which is exactly the knee we are looking for. --canary keeps one
// cheap request per two seconds running across every stage so the report can say
// when the box stopped answering ordinary traffic, not just the load.

import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i += 1; }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const BASE = String(args.base || '').replace(/\/$/, '');
const MIX = String(args.mix || 'read');
const DUR = Number(args.dur || 20);
const TIMEOUT = Number(args.timeout || 15000);
const CONCS = String(args.conc || '10').split(',').map(Number);
const LABEL = String(args.label || MIX);
const ANCHOR = args.anchor ? String(args.anchor) : null;
const MEDIA_KEY = args.mediakey ? String(args.mediakey) : null;
const seats = args.seats ? JSON.parse(readFileSync(String(args.seats), 'utf8')) : [];
const CANARY = args.canary ? String(args.canary) : null;
const HOST = args.host ? String(args.host) : null;
const OUT = args.out ? String(args.out) : null;

const rnd = () => Math.random().toString(36).slice(2, 10);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

function otherSeat(seat) {
  const other = pick(seats);
  return other.username === seat.username ? seats[(seats.indexOf(other) + 1) % seats.length].username : other.username;
}

function readOps() {
  return [
    { n: 'feed', w: 40, m: 'GET', p: '/feed/' },
    { n: 'posts', w: 25, m: 'GET', p: '/posts/' },
    { n: 'notif', w: 15, m: 'GET', p: '/notifications/' },
    { n: 'meta', w: 10, m: 'GET', p: '/meta/' },
    { n: 'post', w: 10, m: 'GET', p: `/posts/${ANCHOR || 1}/` },
  ];
}

function writeOps() {
  return [
    { n: 'comment', w: 45, m: 'POST', p: '/comments/', b: () => ({ post: Number(ANCHOR), text: `loadtest comment ${rnd()}` }) },
    { n: 'react', w: 35, m: 'POST', p: '/reactions/', b: () => ({ target_type: 'post', target_id: String(ANCHOR), kind: 'like' }) },
    { n: 'msg', w: 15, m: 'POST', p: (s) => `/messages/${otherSeat(s)}/`, b: () => ({ text: `loadtest message ${rnd()}` }) },
    { n: 'postw', w: 5, m: 'POST', p: '/posts/', b: () => ({ text: `loadtest post ${rnd()}`, audience: 'public' }) },
  ];
}

function weighted(ops) {
  const total = ops.reduce((sum, op) => sum + op.w, 0);
  return () => {
    let roll = Math.random() * total;
    for (const op of ops) {
      roll -= op.w;
      if (roll <= 0) return op;
    }
    return ops[ops.length - 1];
  };
}

function buildPicker() {
  if (MIX === 'read') return weighted(readOps());
  if (MIX === 'write') return weighted(writeOps());
  if (MIX === 'mixed') {
    const read = weighted(readOps());
    const write = weighted(writeOps());
    return () => (Math.random() < 0.7 ? read() : write());
  }
  if (MIX === 'ping') return () => ({ n: 'ping', m: 'GET', p: '/ping/' });
  if (MIX === 'login') {
    return () => ({
      n: 'login', m: 'POST', p: '/auth/login/',
      b: (seat) => ({ email: `${seat.username}@loadtest.invalid`, password: 'Wrong-Pass-0000' }),
    });
  }
  if (MIX === 'web') {
    const chunks = (args.chunks ? String(args.chunks).split(',') : []).filter(Boolean);
    const ops = [{ n: 'page', w: 30, m: 'GET', p: '/' }];
    for (const chunk of chunks) ops.push({ n: 'chunk', w: 70 / Math.max(chunks.length, 1), m: 'GET', p: chunk });
    return weighted(ops);
  }
  if (MIX === 'media') {
    return weighted([
      { n: 'bucket', w: 50, m: 'GET', p: `/uploads/${MEDIA_KEY}` },
      { n: 'redirect', w: 50, m: 'GET', p: `/media/uploads/${MEDIA_KEY}` },
    ]);
  }
  throw new Error(`unknown mix ${MIX}`);
}

const pickOp = buildPicker();

function classify(err) {
  const code = err?.cause?.code || err?.code || '';
  if (err?.name === 'TimeoutError' || code === 'UND_ERR_HEADERS_TIMEOUT') return 'timeout';
  if (code === 'ECONNREFUSED') return 'refused';
  if (code === 'ECONNRESET') return 'reset';
  if (code === 'EPIPE') return 'epipe';
  if (code === 'UND_ERR_SOCKET') return 'socket';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns';
  if (String(err?.message || '').includes('fetch failed')) return 'fetchfailed';
  return err?.name || 'error';
}

function pct(sorted, q) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

async function one(op, seat, st) {
  const url = BASE + (typeof op.p === 'function' ? op.p(seat) : op.p);
  const headers = { 'X-Forwarded-Proto': 'https' };
  if (HOST) headers.Host = HOST;
  if (seat?.token) headers.Authorization = `Bearer ${seat.token}`;
  let body;
  if (op.m === 'POST') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(op.b(seat));
  }
  const started = performance.now();
  try {
    const res = await fetch(url, { method: op.m, headers, body, signal: AbortSignal.timeout(TIMEOUT) });
    await res.arrayBuffer();
    st.codes[res.status] = (st.codes[res.status] || 0) + 1;
  } catch (err) {
    const key = classify(err);
    st.errs[key] = (st.errs[key] || 0) + 1;
  }
  const ms = performance.now() - started;
  st.lat.push(ms);
  const bucket = st.ops[op.n] || (st.ops[op.n] = { n: 0, lat: [] });
  bucket.n += 1;
  bucket.lat.push(ms);
}

async function stage(conc) {
  const st = { lat: [], codes: {}, errs: {}, ops: {} };
  const deadline = Date.now() + DUR * 1000;
  const started = performance.now();
  const workers = [];
  for (let i = 0; i < conc; i += 1) {
    const seat = seats.length ? seats[i % seats.length] : null;
    workers.push((async () => {
      while (Date.now() < deadline) {
        await one(pickOp(), seat, st);
      }
    })());
  }
  await Promise.all(workers);
  const elapsed = (performance.now() - started) / 1000;
  const sorted = [...st.lat].sort((a, b) => a - b);
  const total = st.lat.length;
  const failures = Object.values(st.errs).reduce((a, b) => a + b, 0)
    + Object.entries(st.codes).filter(([code]) => Number(code) >= 500).reduce((a, [, n]) => a + n, 0);
  const perOp = {};
  for (const [name, bucket] of Object.entries(st.ops)) {
    const opSorted = [...bucket.lat].sort((a, b) => a - b);
    perOp[name] = { n: bucket.n, p50: Math.round(pct(opSorted, 0.5)), p95: Math.round(pct(opSorted, 0.95)) };
  }
  return {
    label: LABEL, mix: MIX, conc, seconds: Number(elapsed.toFixed(1)), requests: total,
    rps: Number((total / elapsed).toFixed(1)),
    p50: Math.round(pct(sorted, 0.5)), p90: Math.round(pct(sorted, 0.9)),
    p95: Math.round(pct(sorted, 0.95)), p99: Math.round(pct(sorted, 0.99)),
    max: Math.round(sorted[sorted.length - 1] || 0),
    codes: st.codes, errs: st.errs, failures, failurePct: Number(((failures / Math.max(total, 1)) * 100).toFixed(2)),
    ops: perOp,
  };
}

const canary = [];
let canaryTimer = null;
if (CANARY) {
  canaryTimer = setInterval(async () => {
    const started = performance.now();
    try {
      const res = await fetch(CANARY, { signal: AbortSignal.timeout(10000) });
      await res.arrayBuffer();
      canary.push({ t: Date.now(), ms: Math.round(performance.now() - started), status: res.status });
    } catch (err) {
      canary.push({ t: Date.now(), ms: Math.round(performance.now() - started), status: classify(err) });
    }
  }, 2000);
}

const results = [];
for (const conc of CONCS) {
  const row = await stage(conc);
  results.push(row);
  console.log(JSON.stringify(row));
  if (OUT) appendFileSync(`${OUT}.jsonl`, `${JSON.stringify(row)}\n`);
  if (args.stopOnFail && row.failurePct > Number(args.stopOnFail)) {
    console.log(`STOP: failure ${row.failurePct}% at conc ${conc}`);
    break;
  }
}
if (canaryTimer) clearInterval(canaryTimer);

const canarySorted = canary.map((c) => c.ms).sort((a, b) => a - b);
const canaryBad = canary.filter((c) => c.status !== 200);
const summary = {
  label: LABEL, base: BASE, canary: CANARY ? {
    samples: canary.length, p50: pct(canarySorted, 0.5), p95: pct(canarySorted, 0.95),
    max: canarySorted[canarySorted.length - 1] || 0, bad: canaryBad.length,
    badSample: canaryBad.slice(0, 5),
  } : null,
  stages: results,
};
console.log('SUMMARY ' + JSON.stringify(summary));
if (OUT) writeFileSync(OUT, JSON.stringify(summary, null, 2));
