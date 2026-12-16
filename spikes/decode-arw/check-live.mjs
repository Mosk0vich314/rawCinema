// Loads the published spike page and prints its first log line (no RAW file involved).
const { chromium } = await import('file:///C:/Users/andre/Documents/GitHub/pawfolio/node_modules/playwright/index.mjs');
const b = await chromium.launch(); const p = await b.newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(process.argv[2]); await p.waitForTimeout(3000);
console.log(JSON.stringify({ log: await p.evaluate(() => document.getElementById('log').textContent), errs }));
await b.close();
