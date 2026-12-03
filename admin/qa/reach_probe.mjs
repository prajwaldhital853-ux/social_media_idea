/**
 * The reach desk, walked in a real browser.
 *
 * Section 11.8 of admin/qa/console.mjs owns the long walkthrough, but that file has
 * not been run since the console started asking before it writes, so nothing in it can
 * be trusted to reach this screen. This probe does one job: it opens the desk as a
 * Client seat and proves the two things that changed there, that the platform-wide
 * pause states what is live and offers only the way out of it, and that the health
 * panel reports a break the desk itself caused.
 *
 *   backend/.venv/Scripts/python.exe .qa/reach_seat.py   # the seat, in exposing_ss_probe
 *   node admin/qa/reach_probe.mjs                        # from the worktree root
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE = process.env.ADMIN_CONSOLE_ORIGIN || 'http://localhost:3002';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EMAIL = 'qa.client@exposing.test';
const PASSWORD = 'exposing-demo-1';
const OUT = path.resolve('admin/qa/shots');
const SECRETS = path.join(OUT, 'reach-seats.json');
const secrets = fs.existsSync(SECRETS) ? JSON.parse(fs.readFileSync(SECRETS, 'utf8')) : {};

const results = [];
const ok = (name, pass, detail = '') => {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `, ${detail}` : ''}`);
};

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(text) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of text.toUpperCase().replace(/=+$/, '').replace(/\s/g, '')) {
    const index = B32.indexOf(char);
    if (index < 0) throw new Error(`not base32: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totp(secret, at = Date.now()) {
  const step = Math.floor(at / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 4294967296), 0);
  counter.writeUInt32BE(step >>> 0, 4);
  const digest = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = digest[19] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24 | digest[offset + 1] << 16
    | digest[offset + 2] << 8 | digest[offset + 3]) >>> 0;
  return String(binary % 1000000).padStart(6, '0');
}

const nap = ms => new Promise(resolve => setTimeout(resolve, ms));
const text = (page, selector) => page.$eval(selector, node => node.textContent.trim());
const many = (page, selector) => page.$$eval(selector, nodes => nodes.map(n => n.textContent.trim()));
const count = (page, selector) => page.$$eval(selector, nodes => nodes.length);

async function clickText(page, selector, needle) {
  const missing = await page.evaluate((sel, want) => {
    const list = [...document.querySelectorAll(sel)];
    const el = list.find(node => node.textContent.includes(want));
    if (!el) return `${want} not found in ${sel} (${list.length} candidates: ${list.slice(0, 6).map(n => n.textContent.trim().slice(0, 28)).join(' / ')})`;
    el.click();
    return null;
  }, selector, needle);
  if (missing) throw new Error(missing);
  await nap(350);
}

/** Type into a box and prove the box took it, the way the long walkthrough does. */
async function clearAndType(page, selector, value) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.evaluate(sel => {
      const box = document.querySelector(sel);
      if (!box) throw new Error(`no box for ${sel}`);
      box.focus();
      if (box.select) box.select();
    }, selector);
    await page.keyboard.press('Backspace');
    await page.type(selector, value);
    const now = await page.evaluate(sel => document.querySelector(sel).value, selector);
    if (now === value) return true;
    await nap(300);
  }
  return false;
}

const statusOf = (page, apiPath) => page.evaluate(target => fetch(target, { credentials: 'include' })
  .then(async res => ({ status: res.status, body: await res.json().catch(() => ({})) })), apiPath);

/** Wait for a node whose text says `needle`, and hand back what it reads. */
async function until(page, selector, needle) {
  await page.waitForFunction(([sel, want]) => {
    const line = document.querySelector(sel);
    if (!line) return false;
    const said = line.children.length
      ? [...line.children].map(part => part.textContent.replace(/\s+/g, ' ').trim()).join(' ')
      : line.textContent;
    return said.includes(want);
  }, { timeout: 40000 }, [selector, needle]);
  return said(page, selector);
}

const said = (page, selector) => page.$eval(selector, node => (node.children.length
  ? [...node.children].map(part => part.textContent.replace(/\s+/g, ' ').trim()).join(' ')
  : node.textContent).trim());

const waitGone = (page, selector) => page.waitForFunction(sel => !document.querySelector(sel),
  { timeout: 40000 }, selector);

/**
 * Press a button that stops and asks first, then answer the sheet. Both what the
 * sheet said and what the server said come back, because the sentence is the part a
 * seat acts on and nobody has read it since.
 */
async function ask(page, selector, label, apiNeedle, { cancel = false } = {}) {
  const opening = page.evaluate((sel, want) => {
    const el = [...document.querySelectorAll(sel)].find(node => node.textContent.includes(want));
    if (!el) throw new Error(`${want} is not on the screen`);
    el.click();
  }, selector, label);
  await Promise.all([opening, page.waitForSelector('.scrim .prompt', { timeout: 40000 })]);
  const sheet = await text(page, '.scrim .prompt');
  if (cancel) {
    await clickText(page, '.prompt-right button', 'Cancel');
    await nap(600);
    return { sheet, status: 0, body: {} };
  }
  const answered = page.waitForResponse(res => new RegExp(apiNeedle).test(res.url())
    && res.request().method() !== 'GET', { timeout: 40000 });
  await clickText(page, '.prompt-right button', label);
  const res = await answered;
  return { sheet, status: res.status(), body: await res.json().catch(() => ({})) };
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--lang=en-US', '--force-device-scale-factor=1'],
});
const dialogues = [];
const consoleErrors = [];
const page = await (await browser.createBrowserContext()).newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
page.on('dialog', dialog => { dialogues.push(dialog.message()); dialog.accept(); });
page.on('pageerror', err => consoleErrors.push(`pageerror: ${err.message}`));
page.on('console', message => {
  if (message.type() !== 'error') return;
  const where = message.location()?.url || '';
  if (/\/api\//.test(where) || /favicon|Download the React/i.test(where + message.text())) return;
  consoleErrors.push(`console: ${message.text()}`);
});

try {
  fs.mkdirSync(OUT, { recursive: true });
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[autocomplete="email"]', { timeout: 40000 });
  await page.type('input[autocomplete="email"]', EMAIL);
  await page.type('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.qr-manual code, input[autocomplete="one-time-code"]', { timeout: 40000 });
  let secret = secrets[EMAIL];
  if (await page.$('.qr-manual code')) {
    secret = await text(page, '.qr-manual code');
    secrets[EMAIL] = secret;
    fs.writeFileSync(SECRETS, JSON.stringify(secrets, null, 2));
    await page.type('input[autocomplete="one-time-code"]', totp(secret));
  } else {
    if (!secret) throw new Error('the seat is enrolled but no secret is cached, delete admin/qa/shots/reach-seats.json');
    await page.type('input[autocomplete="one-time-code"]', totp(secret));
  }
  await page.click('button[type="submit"]');
  await page.waitForSelector('.codes-grid code, .side-nav, .tile, .card-error', { timeout: 40000 });
  if (await page.$('.codes-actions button')) await clickText(page, '.codes-actions button', 'I have saved them');
  await page.waitForSelector('.side-nav', { timeout: 40000 });
  ok('the Client seat is inside the console', true, new URL(page.url()).pathname);

  await page.goto(`${BASE}/algorithm`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-knob="algo_weight_like"]', { timeout: 40000 });
  await page.waitForSelector('[data-health-verdict]', { timeout: 40000 });

  // ── 1. the switch states what is live, and offers one way out of it ───────
  const blocks = await page.$$eval('[data-block]', nodes => nodes.map(n => n.dataset.block));
  const doorFirst = (await statusOf(page, '/api/promotions/config/')).body;
  const wayOut = doorFirst.global_pause ? 'Put paid reach back' : 'Pause every promotion';
  const shownAs = await text(page, '[data-pause-state]');
  const offered = await many(page, '[data-knob="promo_global_pause"] button');
  ok('the desk is still weights, gates and the whole platform, and the platform block is a state, not two alike chips',
    blocks.join(',') === 'weight,gate,switch'
      && (await count(page, '[data-knob="promo_global_pause"] .fchip')) === 0
      && offered.length === 1 && offered[0] === wayOut,
    `${blocks.join(' + ')} · ${offered.length} button: ${offered.join('/')}`);
  ok('the state is said in words, and the words match what the feed is told',
    (doorFirst.global_pause ? shownAs.includes('stopped for every member')
      : shownAs.includes('being shown')) && !shownAs.includes('undefined'),
    `${shownAs} · door global_pause ${doorFirst.global_pause}`);
  // The rest of the walk needs a known starting point, so take the pause off if a
  // previous run left it on.
  if (doorFirst.global_pause) {
    await ask(page, '[data-pause-act]', 'Put paid reach back', 'admin/promotions/algorithm/');
    await until(page, '[data-pause-state]', 'being shown');
  }

  // ── 2. the health panel, before anything was touched ──────────────────────
  const health = (await statusOf(page, '/api/admin/promotions/health/')).body;
  const chips = await many(page, '[data-health-verdict] .health-item > span:last-child');
  const verdictBefore = await text(page, '[data-health-verdict] .health-summary b');
  ok('the desk opens with the reach system counted by its own code, and prints those counts',
    chips.length === 5 && chips[0] === `${health.counts.live} running`
      && chips[2] === `${health.counts.broken} broken`
      && /^[\d,]+ members reachable$/.test(chips[4]),
    chips.join(' · '));
  if (await page.$('[data-health-fine]')) {
    await page.click('[data-health-fine]');
    await nap(500);
  }
  const row = health.campaigns.find(item => item.level !== 'ok') || health.campaigns[0];
  let rowSaid = 'no campaign on the desk';
  if (row) rowSaid = await until(page, `[data-campaign="${row.id}"]`, 'fit its audience');
  ok('each campaign is measured against its own audience: the members who fit it and what the ledger proves',
    !!row && rowSaid.includes(`${row.audience} member`) && rowSaid.includes('handed a card in the last day')
      && !rowSaid.includes('undefined'),
    rowSaid.replace(/\s+/g, ' ').slice(0, 190));
  await page.screenshot({ path: path.join(OUT, 'reach-probe-1-desk.png'), fullPage: true });

  // ── 3. saying no to the switch writes nothing ─────────────────────────────
  const refused = await ask(page, '[data-pause-act]', 'Pause every promotion',
    'admin/promotions/algorithm/', { cancel: true });
  const doorAfterNo = (await statusOf(page, '/api/promotions/config/')).body;
  ok('the switch asks in words who it lands on and where to stop one payer instead, and no writes the platform',
    /campaign/.test(refused.sheet) && /from its own page/.test(refused.sheet)
      && doorAfterNo.global_pause === false
      && (await text(page, '[data-pause-state]')).includes('being shown'),
    `global_pause ${doorAfterNo.global_pause} · ${refused.sheet.replace(/\s+/g, ' ').slice(0, 130)}`);

  // ── 4. pressing it stops everything, and the same screen says so ──────────
  const stopped = await ask(page, '[data-pause-act]', 'Pause every promotion',
    'admin/promotions/algorithm/');
  const doorPaused = (await statusOf(page, '/api/promotions/config/')).body;
  const stoppedAs = await until(page, '[data-pause-state]', 'stopped for every member');
  const named = await until(page, '[data-check="paused"]', 'switched off for the whole platform');
  const verdictOn = await until(page, '[data-health-verdict] .health-summary b', 'not working');
  ok('one press stops every paid campaign, and the open door carries it to the feed',
    stopped.status === 200 && doorPaused.global_pause === true
      && /pause every promotion is on/i.test(stopped.body.detail),
    `${stopped.status} · ${stopped.body.detail}`);
  ok('the block then reads as a state with one button beside it, the way back',
    stoppedAs.includes('stopped for every member')
      && (await many(page, '[data-knob="promo_global_pause"] button')).join() === 'Put paid reach back',
    stoppedAs);
  ok('and the health panel names the pause as the reason nothing is being shown',
    named.includes('Turn the switch back on') && verdictOn === 'Paid reach is not working',
    `${verdictOn} · ${named.replace(/\s+/g, ' ').slice(0, 130)}`);
  await page.screenshot({ path: path.join(OUT, 'reach-probe-2-paused.png'), fullPage: true });

  // ── 5. putting it back is the same one button ─────────────────────────────
  const backOn = await ask(page, '[data-pause-act]', 'Put paid reach back',
    'admin/promotions/algorithm/');
  const doorOff = (await statusOf(page, '/api/promotions/config/')).body;
  await until(page, '[data-pause-state]', 'Paid reach is being shown');
  const bannerOff = await until(page, '.toast', 'pause every promotion is off');
  await waitGone(page, '[data-check="paused"]');
  ok('turning it back off is the same one button, so a spam wave is not a two-hour incident',
    backOn.status === 200 && doorOff.global_pause === false
      && /start being placed again/.test(backOn.sheet)
      && /is off/.test(bannerOff),
    `${backOn.status} · global_pause ${doorOff.global_pause} · ${bannerOff.slice(0, 90)}`);

  // ── 6. a dial turned into a break is caught on the screen that turned it ──
  const capBefore = await page.$eval('[data-knob="promo_daily_cap"] input', node => node.value);
  await clearAndType(page, '[data-knob="promo_daily_cap"] input', '0');
  const zeroed = await ask(page, '[data-algo-save]', 'Save the dials', 'admin/promotions/algorithm/');
  const capDoor = (await statusOf(page, '/api/promotions/config/')).body;
  const zeroLine = await until(page, '[data-check="daily"]', 'may be handed 0 promotions a day');
  const zeroVerdict = await text(page, '[data-health-verdict] .health-summary b');
  ok('a legal number that starves the feed is reported as a stop, beside the box that typed it',
    zeroed.status === 200 && capDoor.caps.daily === 0
      && zeroLine.includes('Set Promotions per person per day above zero')
      && zeroVerdict === 'Paid reach is not working',
    `${capDoor.caps.daily}/day · ${zeroVerdict} · ${zeroLine.replace(/\s+/g, ' ').slice(0, 130)}`);
  await page.screenshot({ path: path.join(OUT, 'reach-probe-3-zero.png'), fullPage: true });

  await clearAndType(page, '[data-knob="promo_daily_cap"] input', capBefore);
  await ask(page, '[data-algo-save]', 'Save the dials', 'admin/promotions/algorithm/');
  await waitGone(page, '[data-check="daily"]');
  const restored = (await statusOf(page, '/api/promotions/config/')).body;
  const verdictAgain = await said(page, '[data-health-verdict] .health-summary b');
  ok('and the check lets go the moment the number does, with no deploy and nobody called',
    restored.caps.daily === Number(capBefore) && !(await page.$('[data-check="daily"]'))
      && verdictAgain === verdictBefore,
    `cap back to ${restored.caps.daily} · verdict "${verdictAgain}" (was "${verdictBefore}")`);

  ok('the desk never fell back on a native dialog, and the console stayed quiet',
    dialogues.length === 0 && consoleErrors.length === 0,
    `${dialogues.length} native dialogs · ${consoleErrors.slice(0, 2).join(' | ') || 'no errors'}`);
} catch (err) {
  ok('the probe reached the end of the desk', false, err.message);
  await page.screenshot({ path: path.join(OUT, 'reach-probe-crash.png'), fullPage: true }).catch(() => undefined);
} finally {
  const failed = results.filter(entry => !entry.pass);
  fs.writeFileSync(path.join(OUT, 'reach-probe-results.json'), JSON.stringify({
    ran_at: new Date().toISOString(), base: BASE, passed: results.length - failed.length,
    total: results.length, failed: failed.map(entry => entry.name),
    console_errors: [...new Set(consoleErrors)].slice(0, 10),
  }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} reach-desk checks passed`
    + `\nconsole errors: ${[...new Set(consoleErrors)].join(' | ') || 'none'}`);
  await browser.close();
  process.exit(failed.length || consoleErrors.length ? 1 : 0);
}
