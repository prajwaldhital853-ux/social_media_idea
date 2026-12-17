import puppeteer from 'puppeteer-core';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'reports', 'exposing-system-guide-2026-12-10.html');
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.goto('file:///' + src.replace(/\\/g, '/'), { waitUntil: 'networkidle0' });
await page.emulateMediaType('print');

const probe = await page.evaluate(() => {
  const out = { toc: [], index: [], colors: new Set(), blocks: [] };
  const lead = (el) => getComputedStyle(el, '::after').content;
  document.querySelectorAll('.toc a').forEach((a) => {
    if (out.toc.length < 6) out.toc.push([a.textContent.trim().slice(0, 46), lead(a)]);
  });
  document.querySelectorAll('.index a').forEach((a) => {
    if (out.index.length < 6) out.index.push([a.textContent.trim().slice(0, 34), lead(a)]);
  });
  document.querySelectorAll('*').forEach((el) => {
    const cs = getComputedStyle(el);
    [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderLeftColor].forEach((c) => {
      if (c && c !== 'rgba(0, 0, 0, 0)') out.colors.add(c);
    });
  });
  const h = (sel) => {
    const el = document.querySelector(sel);
    return el ? Math.round(el.getBoundingClientRect().height) : null;
  };
  out.blocks = [
    ['cover', h('.cover')],
    ['toc', h('.toc')],
    ['parts', document.querySelectorAll('.part').length],
    ['h2', document.querySelectorAll('h2').length],
    ['h3', document.querySelectorAll('h3').length],
    ['tables', document.querySelectorAll('table').length],
    ['pre', document.querySelectorAll('pre').length],
    ['index entries', document.querySelectorAll('.index li, .index a').length],
    ['body scrollHeight', document.body.scrollHeight],
  ];
  return { ...out, colors: [...out.colors] };
});

console.log(JSON.stringify(probe, null, 1).slice(0, 3000));
await browser.close();
