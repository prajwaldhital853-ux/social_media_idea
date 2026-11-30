/**
 * An advert that gets an answer has to show the answer.
 *
 * The complaint this walks: a reader who replied to an advert and opened the payer's
 * profile left no mark on the campaign, and neither the payer's own promotion screen nor
 * the admin's promotions desk showed anything moving. Two accounts and one console seat
 * are run together, in real browsers, in the order a person actually does it:
 *
 *   1. the reader is served the paid card in their feed;
 *   2. they tap the payer's name on it            -> a profile visit is reported;
 *   3. from the payer's profile they press Message, and type a sentence
 *                                                 -> the chat is credited to the run;
 *   4. the payer's open /wallet/promotions screen and the admin's open /promotions
 *      queue both move without anybody reloading.
 *
 *   backend/.venv/Scripts/python.exe .qa/ad_answers_setup.py   # the scene
 *   node .qa/ad_answers.mjs                                    # from the worktree root
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const APP = process.env.QA_BASE || 'http://127.0.0.1:3004';
const CONSOLE = process.env.ADMIN_CONSOLE_ORIGIN || 'http://localhost:3002';
const PASS = 'exposing-demo-1';
const PAYER = { email: 'qa.ad.payer@exposing.test', user: 'qa_ad_payer' };
const READER = { email: 'qa.ad.reader@exposing.test', user: 'qa_ad_reader' };
const STAFF = { email: 'qa.client@exposing.test' };
const PROMO = process.env.QA_PROMO || '190';
const OUT = path.resolve(process.env.QA_OUT || '.qa');
const SECRETS = path.resolve('admin/qa/shots/reach-seats.json');
const secrets = fs.existsSync(SECRETS) ? JSON.parse(fs.readFileSync(SECRETS, 'utf8')) : {};

const results = [];
const ok = (name, pass, detail = '') => {
  results.push({ name, pass: !!pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `, ${detail}` : ''}`);
};
const nap = ms => new Promise(resolve => setTimeout(resolve, ms));

/** One browser per seat: a shared profile would share the session cookie. */
async function open(label) {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--lang=en-US', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  const sent = [];
  page.on('pageerror', err => errors.push(`${label} pageerror: ${err.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const where = message.location()?.url || '';
    if (/\/api\//.test(where) || /favicon|Download the React/i.test(where + message.text())) return;
    errors.push(`${label} console: ${message.text()}`);
  });
  // Every write this seat makes, so a tally can be traced to the door that sent it.
  page.on('request', request => {
    if (request.method() === 'GET' || !/\/api\//.test(request.url())) return;
    sent.push({ url: new URL(request.url()).pathname, body: request.postData() || '' });
  });
  // The answers the app never shows a person: a silent 401 at a door is the
  // difference between "nothing happened" and "the seat was not in it".
  const heard = [];
  page.on('response', res => {
    if (!/\/api\/(auth|promotions|messages)\//.test(res.url())) return;
    heard.push(`${res.status()} ${new URL(res.url()).pathname}`);
  });
  return { browser, page, errors, sent, heard };
}

const goto = (page, to) => page.goto(APP + to, { waitUntil: 'domcontentloaded', timeout: 60000 });
const body = page => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));

/**
 * Both desks keep their live line inside the app, where the walk cannot see it.
 * Wrapping the constructor before the page runs records the stream it opened and the
 * frames it was handed, so "the number moved" can be told apart from "the page was
 * re-read".
 */
const watchStream = page => page.evaluateOnNewDocument(() => {
  window.__frames = [];
  const Real = window.EventSource;
  function Watched(url, options) {
    const stream = new Real(url, options);
    window.__stream = url;
    stream.addEventListener('pulse', event => window.__frames.push(String(event.data).slice(0, 140)));
    stream.addEventListener('message', event => window.__frames.push(String(event.data).slice(0, 140)));
    return stream;
  }
  Watched.prototype = Real.prototype;
  ['CONNECTING', 'OPEN', 'CLOSED'].forEach(key => { Watched[key] = Real[key]; });
  window.EventSource = Watched;
});

async function memberSignIn(page, account) {
  await goto(page, '/login');
  await page.waitForSelector('.login-content input.login-input, input.login-input', { timeout: 40000 });
  const shape = await page.$$eval('input.login-input', nodes => nodes.length);
  if (shape < 2) throw new Error(`the sign-in screen shows ${shape} boxes, not an email and a password`);
  // Typed with the keyboard, because a value written straight into the box can land
  // before React is listening: the box looks full and the form still thinks it is empty.
  for (const [index, value] of [[0, account.email], [1, PASS]]) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const box = (await page.$$('input.login-input'))[index];
      await box.focus();
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyA');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      await box.type(value, { delay: 15 });
      const now = await page.$$eval('input.login-input', (nodes, i) => (nodes[i] ? nodes[i].value : null), index);
      if (now === value) break;
      if (attempt === 3) throw new Error(`the ${index ? 'password' : 'email'} box would not take its text`);
      await nap(300);
    }
  }
  const armed = await page.$eval('.login-submit', el => !el.disabled).catch(() => false);
  if (!armed) throw new Error('the sign-in button stayed disabled after both boxes were filled');
  await page.click('.login-submit');
  await page.waitForFunction(() => location.pathname === '/' || !!document.querySelector('.auth-code'),
    { timeout: 40000 });
  if (await page.evaluate(() => !!document.querySelector('.auth-code'))) {
    throw new Error('the seat asked for an email code: run .qa/ad_answers_setup.py first');
  }
  await nap(1200);
}

/** Press the thing the walk is after, at its own centre, the way a finger would. */
async function tap(page, scope, needle) {
  const found = await page.evaluate(([s, n]) => {
    const el = [...document.querySelectorAll(s)].find(row => (row.textContent || '').includes(n));
    if (!el) return false;
    el.setAttribute('data-qa-target', '1');
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    return true;
  }, [scope, needle]);
  if (!found) throw new Error(`nothing matching "${needle}" under ${scope}: ${(await body(page)).slice(0, 200)}`);
  await nap(400);
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-qa-target="1"]');
    const r = el.getBoundingClientRect();
    const point = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, hit: !!point && el.contains(point) };
  });
  const from = await page.evaluate(() => location.pathname + location.search);
  if (box.hit) await page.mouse.click(box.x, box.y);
  else await page.evaluate(() => document.querySelector('[data-qa-target="1"]').click());
  await nap(1500);
  // A card the feed is still settling can slide out from under a coordinate click.
  // The element's own press answers for it: the handler is the one a tap runs.
  const moved = await page.evaluate(start => (location.pathname + location.search) !== start, from);
  if (!moved) await page.evaluate(() => document.querySelector('[data-qa-target="1"]')?.click());
  await page.evaluate(() => document.querySelector('[data-qa-target]')?.removeAttribute('data-qa-target'));
  await nap(500);
}

const waitPath = (page, needle) => page.waitForFunction(frag => location.pathname.includes(frag)
  || location.href.includes(frag), { timeout: 40000 }, needle);

/** The reader's feed has to actually be carrying this payer's paid card. */
async function awaitAdCard(page, needle) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await goto(page, '/');
    await page.waitForSelector('.post', { timeout: 40000 });
    // A guest sees the label on a card nobody billed, so the walk refuses to read a
    // page the seat is not sitting on.
    const seated = await page.waitForFunction(() => !document.querySelector('.topbar-auth'),
      { timeout: 15000 }).then(() => true).catch(() => false);
    if (!seated) { await nap(1200); continue; }
    const seen = await page.waitForFunction(want => [...document.querySelectorAll('.post')].some(card =>
      card.querySelector('.promoted-chip')
      && (card.querySelector('.post-name')?.textContent || '').includes(want)),
    { timeout: 15000 }, needle).then(() => true).catch(() => false);
    if (seen) return true;
    await nap(1200);
  }
  return false;
}

const figure = (page, label) => page.evaluate(want => {
  const cell = [...document.querySelectorAll('.promo-figures div')]
    .find(row => (row.querySelector('span')?.textContent || '').includes(want));
  return cell ? cell.querySelector('b')?.textContent?.trim() || '' : '';
}, label);

const adminCell = (page, id) => page.evaluate(promo => {
  const row = document.querySelector(`tbody[data-promo="${promo}"]`);
  if (!row) return null;
  return {
    chats: row.querySelector('[data-chats]')?.textContent?.trim() || '',
    line: row.querySelector('[data-answers-line]')?.textContent?.replace(/\s+/g, ' ').trim() || '',
  };
}, id);

/** The console's own second door, the way the reach desk answers it. */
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

async function consoleSignIn(page) {
  await page.goto(`${CONSOLE}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[autocomplete="email"]', { timeout: 40000 });
  await page.type('input[autocomplete="email"]', STAFF.email);
  await page.type('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await page.waitForSelector('.qr-manual code, input[autocomplete="one-time-code"]', { timeout: 40000 });
  let secret = secrets[STAFF.email];
  if (await page.$('.qr-manual code')) {
    secret = await page.$eval('.qr-manual code', el => el.textContent.trim());
    secrets[STAFF.email] = secret;
    fs.mkdirSync(path.dirname(SECRETS), { recursive: true });
    fs.writeFileSync(SECRETS, JSON.stringify(secrets, null, 2));
  }
  if (!secret) throw new Error('the seat is enrolled and no secret is cached');
  await page.type('input[autocomplete="one-time-code"]', totp(secret));
  await page.click('button[type="submit"]');
  await page.waitForSelector('.side-nav, .codes-grid code', { timeout: 40000 });
  if (await page.$('.codes-actions button')) {
    await page.evaluate(() => {
      [...document.querySelectorAll('.codes-actions button')]
        .find(b => b.textContent.includes('I have saved them'))?.click();
    });
  }
  await page.waitForSelector('.side-nav', { timeout: 40000 });
}

const admin = await open('admin');const payer = await open('payer');
const reader = await open('reader');

try {
  fs.mkdirSync(OUT, { recursive: true });
  await watchStream(payer.page);
  await watchStream(admin.page);

  // --- the payer's own screen, already open on the numbers -------------------
  await memberSignIn(payer.page, PAYER);
  await goto(payer.page, '/wallet/promotions');
  await payer.page.waitForSelector('.promo-card', { timeout: 40000 });
  const beforePayer = {
    profile: await figure(payer.page, 'Profile visit'),
    messages: await figure(payer.page, 'Message'),
    shown: await figure(payer.page, 'Shown'),
  };
  ok('the payer sees their campaign on their own promotion screen',
    !!beforePayer.profile, JSON.stringify(beforePayer));

  // --- the console's queue, already open on the same campaign ----------------
  await consoleSignIn(admin.page);
  await admin.page.goto(`${CONSOLE}/promotions`, { waitUntil: 'domcontentloaded' });
  await admin.page.waitForSelector('button', { timeout: 40000 });
  // The queue opens on what needs a decision. A run already serving is under the
  // other tab, so the walk asks for it the way a seat checking an advert would.
  await tap(admin.page, 'button', 'Signed off and running');
  await admin.page.waitForSelector(`tbody[data-promo="${PROMO}"]`, { timeout: 40000 });
  const beforeAdmin = await adminCell(admin.page, PROMO);
  ok('the queue carries an Answers column with the profile count in it',
    !!beforeAdmin && /\d+ profile/.test(beforeAdmin.line), JSON.stringify(beforeAdmin));

  // --- the reader answers the advert ----------------------------------------
  // --- the reader answers the advert ----------------------------------------
  await memberSignIn(reader.page, READER);
  ok('the reader is handed this payer their own paid card',
    await awaitAdCard(reader.page, PAYER.user));
  const trackedRes = reader.page.waitForResponse(
    r => /\/api\/promotions\/\d+\/track\/$/.test(new URL(r.url()).pathname)
      && r.request().method() === 'POST', { timeout: 40000 }).catch(() => null);
  await tap(reader.page, '.post:has(.promoted-chip) .post-name', PAYER.user);
  await waitPath(reader.page, `/u/${PAYER.user}`);
  const tracked = reader.sent.find(row => /\/api\/promotions\/\d+\/track\/$/.test(row.url)
    && /"profile"/.test(row.body));
  ok('tapping the payer on the card reports a profile visit for that campaign',
    !!tracked, tracked ? `${tracked.url} ${tracked.body}` : `writes: ${JSON.stringify(reader.sent)}`);
  const answer = await trackedRes.then(res => (res ? res.json().catch(() => ({})) : {})).catch(() => ({}));
  ok('the server banks the visit against the campaign',
    Number(answer.profile_visits) >= 1, JSON.stringify(answer));
  const answered = tracked ? (tracked.url.match(/(\d+)/) || [])[1] : PROMO;
  ok('the visit is credited to the campaign the reader was actually shown',
    String(answered) === String(PROMO), `campaign ${answered}`);
  await nap(1500);

  await tap(reader.page, 'button.ghost-btn', 'Message');
  await waitPath(reader.page, `/messages/${PAYER.user}`);
  const carried = await reader.page.evaluate(() => location.search);

  const sentence = `Is the ${Date.now().toString().slice(-4)} bowl still available?`;
  await reader.page.waitForSelector('.chat-compose textarea', { timeout: 40000 });
  await reader.page.evaluate(text => {
    const input = document.querySelector('.chat-compose textarea');
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, sentence);
  await nap(250);
  await reader.page.evaluate(() => document.querySelector('.chat-compose button.chat-send')?.click());
  let posted = [];
  for (let attempt = 0; attempt < 30; attempt += 1) {
    posted = reader.sent.filter(row => /^\/api\/messages\/[^/]+\/?$/.test(row.url)
      && row.body && row.body.includes('"text"'));
    if (posted.length) break;
    await nap(500);
  }
  const chatBody = posted.map(row => `${row.url} ${row.body}`).join(' ; ');
  // Whether this tab could name the campaign is no longer the question the payer
  // cares about; the walk records which way it went and the ledger settles it.
  ok('the sentence reaches the chat door', !!posted.length,
    chatBody || `no chat POST, writes: ${JSON.stringify(reader.sent.slice(-6))} at ${carried}`);
  await nap(1800);

  // --- both screens move with nobody reloading -------------------------------
  let afterPayer = beforePayer;
  let afterAdmin = beforeAdmin;

  const payerMoved = await payer.page.waitForFunction(() => {
    const pick = want => {
      const cell = [...document.querySelectorAll('.promo-figures div')]
        .find(row => (row.querySelector('span')?.textContent || '').includes(want));
      return cell ? cell.querySelector('b')?.textContent?.trim() || '' : '';
    };
    const now = { profile: pick('Profile visit'), messages: pick('Message') };
    window.__figures = now;
    return now.profile !== '' && now.messages !== ''
      && Number(now.profile) >= 1 && Number(now.messages) >= 1;
  }, { timeout: 25000 }).then(() => true).catch(() => false);
  afterPayer = await payer.page.evaluate(() => window.__figures || afterPayer);
  const payerWire = await payer.page.evaluate(() => ({
    stream: window.__stream || 'none',
    frames: (window.__frames || []).filter(row => /promo_metric/.test(row)).slice(-4),
  }));
  ok("the payer's open promotion screen counts the visit and the message by itself",
    payerMoved, `${JSON.stringify({ before: beforePayer, after: afterPayer })} wire ${JSON.stringify(payerWire)}`);

  const adminMoved = await admin.page.waitForFunction(promo => {
    const row = document.querySelector(`tbody[data-promo="${promo}"]`);
    if (!row) return false;
    const chats = row.querySelector('[data-chats]')?.textContent?.trim() || '';
    const line = row.querySelector('[data-answers-line]')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    window.__answers = { chats, line };
    return Number(chats) >= 1 && /\d+ profile/.test(line) && !/\b0 profile\b/.test(line);
  }, { timeout: 25000 }, PROMO).then(() => true).catch(() => false);
  afterAdmin = await admin.page.evaluate(() => window.__answers || afterAdmin);
  const wire = await admin.page.evaluate(() => ({
    stream: window.__stream || 'none',
    frames: (window.__frames || []).slice(-6),
  }));
  ok('the console queue shows the answer arriving without a reload',
    adminMoved, `${JSON.stringify({ before: beforeAdmin, after: afterAdmin })} wire ${JSON.stringify(wire)}`);

  // --- and the numbers are the server's, not the page's ----------------------
  const ledger = await admin.page.evaluate(async promo => {
    const res = await fetch(`/api/admin/promotions/${promo}`, { credentials: 'include' });
    return res.json();
  }, PROMO);
  const row = ledger.campaign || ledger.promotion || ledger;
  ok('the stored campaign holds both answers',
    Number(row.profile_visits) >= 1 && Number(row.messages) >= 1,
    `profile ${row.profile_visits}, messages ${row.messages}, shown ${row.impressions}`);

  await payer.page.screenshot({ path: path.join(OUT, 'ad-answers-payer.png') }).catch(() => {});
  await admin.page.screenshot({ path: path.join(OUT, 'ad-answers-admin.png') }).catch(() => {});
  await reader.page.screenshot({ path: path.join(OUT, 'ad-answers-chat.png') }).catch(() => {});
} catch (err) {
  const where = [];
  for (const seat of [['payer', payer], ['reader', reader], ['admin', admin]]) {
    const [label, box] = seat;
    const at = await box.page.evaluate(() => location.pathname + location.search).catch(() => 'no page');
    const said = await body(box.page).catch(() => '');
    where.push(`${label}@${at}: ${said.slice(0, 120)} :: ${box.heard.slice(-8).join(', ')}`);
  }
  ok('the walk ran', false, `${String(err && err.message || err)} || ${where.join(' || ')}`);
} finally {
  const errors = [...admin.errors, ...payer.errors, ...reader.errors];
  ok('no page threw on the way', errors.length === 0, errors.slice(0, 4).join(' | '));
  await Promise.all([admin.browser.close(), payer.browser.close(), reader.browser.close()]);
  fs.writeFileSync(path.join(OUT, 'ad-answers-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(row => !row.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks green`);
  // A hard exit drops whatever is still travelling down a pipe, and this file is
  // read through one.
  process.exitCode = failed ? 1 : 0;
}
