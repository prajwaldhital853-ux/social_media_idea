/** What a crawler sees once the browser has run the page's own JavaScript. */
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'https://exposing.online/marketplace';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const page = await browser.newPage();
await page.setUserAgent(
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
);
await page.setViewport({ width: 412, height: 915, isMobile: true });

const failed = [];
const statuses = [];
page.on('requestfailed', r => failed.push(`${r.url()} ${r.failure()?.errorText}`));
page.on('response', r => { if (r.url().includes('/api/')) statuses.push(`${r.status()} ${r.url().replace('https://exposing.online', '')}`); });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
page.on('pageerror', e => errors.push('PAGEERROR ' + String(e).slice(0, 200)));

await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise(r => setTimeout(r, 2500));

const seen = await page.evaluate(() => ({
  title: document.title,
  words: document.body.innerText.split(/\s+/).filter(Boolean).length,
  text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400),
  cards: document.querySelectorAll('.market-card').length,
  skeletons: document.querySelectorAll('.market-card.skeleton').length,
  empty: document.querySelectorAll('.empty-state').length,
  links: document.querySelectorAll('a[href]').length,
}));

console.log(JSON.stringify(seen, null, 2));
console.log('api responses:', statuses.slice(0, 12).join(' | ') || 'none');
console.log('failed requests:', failed.slice(0, 8).join(' | ') || 'none');
console.log('console errors:', errors.slice(0, 6).join(' | ') || 'none');

await browser.close();
