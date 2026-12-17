import puppeteerCore from 'puppeteer-core';
const browser = await puppeteerCore.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new' });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
await page.goto('file:///D:/social_medial/.qa/profile-actions-replica.html');
const measure = sel => page.$$eval(`${sel} .profile-actions > *`, els => els.map(el => ({
  cls: el.className, w: Math.round(el.getBoundingClientRect().width), text: (el.textContent.trim() || el.getAttribute('aria-label') || '').slice(0, 14),
})));
console.log('390px:', JSON.stringify(await measure('.stage')));
console.log('360px:', JSON.stringify(await measure('.stage.narrow')));
await page.screenshot({ path: '.qa/profile-actions-390.png' });
await browser.close();
