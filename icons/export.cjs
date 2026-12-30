// Draws spark.svg at every size the browser uses. Run after changing it: NODE_PATH="$(npm root -g)" node icons/export.cjs
const fs = require('node:fs'), path = require('node:path'), { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage();
  const svg = fs.readFileSync(path.join(__dirname, 'spark.svg'), 'utf8');
  for (const size of [16, 20, 24, 28, 32, 40, 48, 64, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(__dirname, `spark${size}.png`), omitBackground: true });
  }
  await browser.close();
})();
