/** What the page becomes when the browser's own list read never answers, which is exactly what
 *  a crawler gets: robots.txt says Disallow: /api/, so Googlebot never fetches the list. */
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://127.0.0.1:3008/marketplace';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915, isMobile: true });
await page.setRequestInterception(true);
page.on('request', r => {
  if (r.url().includes('/api/marketplace')) return r.abort();
  return r.continue();
});

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await new Promise(r => setTimeout(r, 6000));

const seen = await page.evaluate(() => ({
  words: document.body.innerText.split(/\s+/).filter(Boolean).length,
  text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 260),
  cards: document.querySelectorAll('.market-card').length,
  skeletons: document.querySelectorAll('.market-card.skeleton').length,
  emptyState: document.querySelectorAll('.empty-state').length,
  emptyText: document.querySelector('.empty-state')?.innerText?.replace(/\s+/g, ' ').slice(0, 120) || '',
}));

console.log(JSON.stringify(seen, null, 2));
await browser.close();
