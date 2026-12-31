// Serves the site under a subfolder, as GitHub Pages does, and checks installing and offline use.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const BASE = '/expensetracker/';
let marker = '';

const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.replace(BASE, '') || 'index.html';
  const file = path.join(__dirname, path.basename(name));
  if (!req.url.startsWith(BASE) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/plain' });
  res.end(name === 'index.html' ? fs.readFileSync(file, 'utf8') + marker : fs.readFileSync(file));
});

(async () => {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);

    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    assert.ok(manifest.url.endsWith('manifest.webmanifest'));
    assert.deepEqual(manifest.errors, []);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(installabilityErrors.filter(e => e.errorId !== 'in-incognito'), []);

    // A published change arrives in the background and shows on the following open.
    marker = '<i id="new-version"></i>';
    await page.reload();
    await page.waitForFunction(async () => {
      const saved = await caches.match(new URL('./', location).href);
      return (await saved.text()).includes('new-version');
    });

    // Really stop the server, so nothing can come from the network.
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await page.goto(url + '?from=home');
    assert.equal(await page.locator('#new-version').count(), 1, 'opens the updated copy offline');
    await page.fill('#amount', '45');
    await page.getByRole('radio', { name: 'Food' }).check();
    await page.click('#save');
    await page.reload();
    assert.equal(await page.textContent('#total'), '฿45', 'saves and reopens offline');
    console.log('All offline checks passed');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
