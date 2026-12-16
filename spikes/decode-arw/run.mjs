// Drives the spike page in headless Chromium and prints the timings.
// Usage: node run.mjs <base url of the page> <file.ARW>...
const { chromium } = await import('file:///C:/Users/andre/Documents/GitHub/pawfolio/node_modules/playwright/index.mjs');
const [pageUrl, ...files] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext();
for (const f of files) {
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('pageerror', e.message));
  page.on('console', m => { if (m.type() === 'error') console.log('console error:', m.text()); });
  await page.goto(pageUrl + '?file=' + f);
  await page.waitForFunction(() => document.getElementById('log').textContent.includes('done'), null, { timeout: 400000 });
  console.log(f, JSON.stringify(await page.evaluate(() => document.getElementById('log').textContent)));
  if (f === files[0]) await page.locator('#c').screenshot({ path: 'preview.png' }).catch(() => {});
  await page.close();
}
await browser.close();
