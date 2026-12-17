/** The crawler's view of one address: robots.txt rules /api/ out, so Google is handed the HTML
 *  and nothing else. Blocks every API call, waits, then says what is actually on the screen. */
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://127.0.0.1:3008/';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915, isMobile: true });
await page.setRequestInterception(true);
page.on('request', r => (r.url().includes('/api/') ? r.abort() : r.continue()));

const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
page.on('pageerror', e => errors.push(`pageerror: ${String(e).slice(0, 140)}`));

const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await new Promise(r => setTimeout(r, 6000));

const seen = await page.evaluate(() => ({
  words: document.body.innerText.split(/\s+/).filter(Boolean).length,
  text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 200),
  marketCards: document.querySelectorAll('a.market-card, button.market-card').length,
  postCards: document.querySelectorAll('article.post').length,
  personRows: document.querySelectorAll('.suggest-id, .people-id, .search-person, .people-page-owner').length,
  reels: document.querySelectorAll('.reel-slide, .reel-card, .reels-page article').length,
  skeletons: document.querySelectorAll('.skeleton, .feed-skeleton, .sk-block').length,
  emptyState: document.querySelectorAll('.empty-state, .feed-empty').length,
  emptyText: document.querySelector('.empty-state, .feed-empty')?.innerText?.replace(/\s+/g, ' ').slice(0, 120) || '',
  links: new Set([...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'))).size,
  postLinks: [...document.querySelectorAll('a[href^="/post/"]')].length,
  profileLinks: [...document.querySelectorAll('a[href^="/u/"]')].length,
  listingLinks: [...document.querySelectorAll('a[href^="/marketplace/"]')].length,
}));

console.log(JSON.stringify({ url, status: res.status(), ...seen, errors: errors.slice(0, 6) }, null, 2));
await browser.close();
