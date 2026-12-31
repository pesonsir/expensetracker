// Checks the GitHub backup against a stand-in for GitHub's API.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const gitSha = b => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const gh = { file: null, private: true, writable: true, online: true, loseReply: false, puts: 0, beforePut: null };
const saved = () => JSON.parse(gh.file).items;

async function api(route) {
  const req = route.request();
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-methods': 'GET, PUT' };
  const reply = (status, body) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  if (!gh.online) return route.abort();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if ((await req.allHeaders()).authorization !== 'Bearer good-key') return reply(401, {});
  if (req.url().endsWith('/repos/pesonsir/expenses-data')) return reply(200, { private: gh.private });
  assert.ok(req.url().endsWith('/contents/expenses.json'));
  if (req.method() === 'GET') {
    if (!gh.file) return reply(404, {});
    const lines = gh.file.toString('base64').replace(/(.{60})/g, '$1\n');
    return reply(200, { sha: gitSha(gh.file), encoding: 'base64', content: lines });
  }
  if (!gh.writable) return reply(403, {});
  if (gh.beforePut) { const f = gh.beforePut; gh.beforePut = null; await f(); }
  const body = req.postDataJSON();
  if (gh.file && !body.sha) return reply(422, {});
  if (gh.file && body.sha !== gitSha(gh.file)) return reply(409, {});
  gh.file = Buffer.from(body.content, 'base64');
  gh.puts++;
  if (gh.loseReply) { gh.loseReply = false; return route.abort(); }
  return reply(200, { content: { sha: gitSha(gh.file) } });
}

(async () => {
  const browser = await chromium.launch();
  try {
    const device = async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await context.route('https://app.test/**', r => r.request().url() === 'https://app.test/'
        ? r.fulfill({ contentType: 'text/html', body: html }) : r.fulfill({ status: 404 }));
      await context.route('https://api.github.com/**', api);
      const page = await context.newPage();
      page.on('pageerror', e => { throw e; });
      await page.goto('https://app.test/');
      return page;
    };
    const status = (page, text) => page.locator('#github-status').filter({ hasText: text }).waitFor({ timeout: 5000 });
    const add = async (page, amount, note = '') => {
      await page.fill('#amount', amount);
      await page.getByRole('radio', { name: 'Food' }).check();
      await page.fill('#note', note);
      await page.click('#save');
    };
    const connect = async (page, key) => { await page.fill('#token', key); await page.click('#connect'); };
    const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('expenses.v1') || '[]'));
    // Waits until GitHub holds exactly what the device holds.
    const settled = async page => {
      for (let i = 0; i < 100; i++) {
        if (gh.file && JSON.stringify(saved()) === JSON.stringify(await stored(page))) { await status(page, 'All saved'); return; }
        await new Promise(r => setTimeout(r, 50));
      }
      assert.fail('GitHub copy never matched the device');
    };

    const a = await device();
    await add(a, '10', 'ข้าวผัด 🍚');
    assert.equal(gh.puts, 0, 'nothing is sent before connecting');

    await connect(a, 'bad-key');
    await status(a, 'did not accept the key');
    await a.click('#disconnect');
    assert.equal(await a.evaluate(() => localStorage.getItem('expenses.github.v1')), null, 'disconnecting removes the key');

    gh.private = false;
    await connect(a, 'good-key');
    await status(a, 'repo is public');
    assert.equal(gh.file, null, 'never saves to a public repo');
    gh.private = true;
    gh.writable = false;
    await a.click('#sync');
    await status(a, 'Read and write');
    gh.writable = true;
    await a.click('#sync');
    await settled(a);
    assert.equal(saved()[0].note, 'ข้าวผัด 🍚');

    const puts = gh.puts;
    await a.click('#sync');
    await status(a, 'All saved');
    assert.equal(gh.puts, puts, 'no new save when nothing changed');

    gh.online = false;
    await add(a, '20');
    await status(a, 'Could not reach GitHub');
    assert.equal(saved().length, 1);
    gh.online = true;
    await a.evaluate(() => window.dispatchEvent(new Event('online')));
    await settled(a);
    assert.equal(saved().length, 2, 'catches up once online');

    // GitHub saved it but the reply got lost, then the expense was deleted: it must stay deleted.
    gh.loseReply = true;
    await add(a, '30', 'temporary');
    await status(a, 'Could not reach GitHub');
    assert.equal(saved().length, 3);
    await a.locator('#list .row', { hasText: 'temporary' }).click();
    await a.click('#delete');
    await settled(a);
    assert.equal(saved().length, 2, 'a deleted expense does not come back');

    // An expense added while a save is on its way is sent too.
    gh.beforePut = () => add(a, '41');
    await add(a, '40');
    await settled(a);
    assert.equal(saved().length, 4);

    // A new phone gets everything back, and adding there loses nothing.
    const b = await device();
    await add(b, '50');
    await connect(b, 'good-key');
    await settled(b);
    assert.equal(saved().length, 5);
    await add(a, '60');
    await settled(a);
    assert.equal(saved().length, 6, 'the first phone picks up the other one before saving');

    const good = gh.file;
    gh.file = Buffer.from('not a backup');
    await add(a, '70');
    await status(a, 'left alone');
    assert.equal(gh.file.toString(), 'not a backup', 'an unreadable copy is not overwritten');
    gh.file = good;

    assert.ok(!good.toString().includes('good-key'), 'the key is never in the saved copy');
    if (process.argv[2]) await a.locator('.backup').last().screenshot({ path: process.argv[2] });
    console.log('All GitHub backup checks passed');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
