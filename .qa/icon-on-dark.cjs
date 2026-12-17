// Put the icon the build actually shipped on a dark tray, at the sizes Android draws it.
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const src = process.argv[2] || '../native/android/app/src/main/res/drawable-xxhdpi/notification_icon.png';
const b64 = fs.readFileSync(path.resolve(__dirname, src)).toString('base64');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--force-device-scale-factor=1'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 210, deviceScaleFactor: 2 });
  const url = `data:image/png;base64,${b64}`;
  await page.setContent(
    `<body style="margin:0;background:#1b1d22;display:flex;gap:26px;align-items:center;padding:24px">
      <img style="width:24px;height:24px" src="${url}">
      <img style="width:64px;height:64px;background:#000" src="${url}">
      <img style="width:160px;height:160px;background:#000" src="${url}">
    </body>`,
  );
  await page.screenshot({ path: path.resolve(__dirname, 'built-icon-on-dark.png') });
  await browser.close();
  console.log('wrote .qa/built-icon-on-dark.png');
})();
