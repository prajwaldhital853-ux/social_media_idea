import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'url';
import path from 'path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'reports', 'exposing-testing-report-2026-12-07.html');
const out = path.join(here, '..', 'reports', 'exposing-testing-report-2026-12-07.pdf');

const browser = await puppeteer.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.goto('file:///' + src.replace(/\\/g, '/'), { waitUntil: 'networkidle0' });
await page.pdf({
  path: out,
  format: 'A4',
  printBackground: true,
  margin: { top: '16mm', bottom: '16mm', left: '15mm', right: '15mm' },
  displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate:
    '<div style="font-family: Arial, sans-serif; font-size: 7.5pt; color:#5c6470; width:100%; padding:0 15mm; display:flex; justify-content:space-between;">' +
    '<span>Exposing platform testing report, 7 Dec 2026</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>',
  footerFontSize: 8,
});
await browser.close();
console.log('written', out);
