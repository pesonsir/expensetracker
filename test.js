// Drives the real page at phone size. Run: node test.js [screenshot.png]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Asia/Bangkok',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // 1 AM on 1 January in Bangkok is still 31 December in UTC.
    await page.clock.install({ time: new Date('2026-12-31T18:00:00Z') });
    await page.goto(pathToFileURL(path.join(__dirname, 'index.html')).href);

    const rows = page.locator('#list .row');
    const add = async (amount, category, note = '', date) => {
      await page.fill('#amount', amount);
      await page.getByRole('radio', { name: category }).check();
      if (date) await page.fill('#date', date);
      await page.fill('#note', note);
      await page.click('#save');
    };

    assert.equal(await page.inputValue('#date'), '2027-01-01', 'defaults to the local date');

    for (const bad of ['', '0', '-5', 'abc', '1.234', '1,2', '.']) {
      await page.fill('#amount', bad);
      await page.click('#save');
      assert.match(await page.textContent('#error'), /Enter an amount/, `rejects "${bad}"`);
    }
    await page.fill('#amount', '10');
    await page.click('#save');
    assert.match(await page.textContent('#error'), /Pick a category/);
    assert.equal(await rows.count(), 0);

    await add('1,200', 'Gym', '', '2027-01-01');
    await add('800', 'Gas', '', '2027-01-02');
    await add('399', 'Phone bill', '', '2027-01-02');
    await add('59.50', 'Food', '<b>Pad thai</b>', '2027-01-03');
    assert.equal(await rows.count(), 4);
    assert.match(await rows.nth(0).textContent(), /Food.*3 Jan 2027.*<b>Pad thai<\/b>.*฿59\.50/, 'newest first, note shown as text');
    assert.match(await rows.nth(3).textContent(), /Gym.*฿1,200/);

    await page.reload();
    assert.equal(await rows.count(), 4, 'kept after reload');

    await rows.nth(0).click();
    assert.equal(await page.inputValue('#amount'), '59.5');
    await page.fill('#amount', '65');
    await page.fill('#note', 'Pad thai');
    await page.click('#save');
    assert.equal(await rows.count(), 4, 'an edit does not add a row');
    assert.match(await rows.nth(0).textContent(), /฿65$/);

    await rows.nth(1).click();
    await page.click('#cancel');
    assert.equal(await page.textContent('#title'), 'Add expense');

    await rows.nth(1).click();
    await page.click('#delete');
    assert.equal(await rows.count(), 3);
    await page.click('#undo');
    assert.equal(await rows.count(), 4, 'undo restores it');
    await rows.nth(1).click();
    await page.click('#delete');
    await page.reload();
    assert.equal(await rows.count(), 3, 'delete is kept after reload');

    // Left: Food 65, Gas 800, Gym 1,200 (the phone bill was deleted).
    const lines = () => page.locator('#breakdown div').allTextContents();
    assert.equal(await page.textContent('#month'), 'January 2027');
    assert.equal(await page.textContent('#total'), '฿2,065');
    assert.deepEqual(await lines(), ['Food฿65', 'Gas฿800', 'Phone bill฿0', 'Gym฿1,200', 'Others฿0']);
    assert.ok(await page.isDisabled('#prev') && await page.isDisabled('#next'));

    await add('0.10', 'Food', '', '2026-11-30');
    await add('0.20', 'Food', '', '2026-11-01');
    assert.equal(await page.textContent('#month'), 'November 2026', 'shows the month just saved to');
    assert.equal(await page.textContent('#total'), '฿0.30');
    assert.ok(await page.isDisabled('#prev'));
    await page.click('#next');
    assert.equal(await page.textContent('#month'), 'December 2026');
    assert.equal(await page.textContent('#total'), '฿0');
    assert.ok(await page.isVisible('#empty'));
    await page.click('#next');
    assert.equal(await page.textContent('#total'), '฿2,065', 'other months are not counted');

    await page.clock.setSystemTime(new Date('2027-02-01T03:00:00Z'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.inputValue('#date'), '2027-02-01', 'date moves on when left open');
    assert.equal(await page.textContent('#month'), 'February 2027');
    await page.click('#prev');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, 'no sideways scrolling');
    if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });

    // Backup: save, lose one expense, change another, restore.
    const status = page.locator('#backup-status');
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('expenses.v1')));
    const before = await stored();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
    assert.equal(download.suggestedFilename(), 'expenses-backup-2027-02-01.txt');
    const backup = fs.readFileSync(await download.path(), 'utf8');
    const restore = text => page.setInputFiles('#file', { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });

    await rows.nth(0).click();
    await page.click('#delete');
    await rows.nth(0).click();
    await page.fill('#amount', '900');
    await page.click('#save');
    await restore(backup);
    await status.filter({ hasText: 'Restored 1 expense.' }).waitFor();
    assert.equal(await page.textContent('#total'), '฿2,165', 'restores the lost one and keeps the newer edit');
    await restore(backup);
    await status.filter({ hasText: 'already here' }).waitFor();

    const current = await stored();
    const damaged = JSON.parse(backup);
    damaged.items[1].date = '2027-02-31';
    for (const bad of ['hello', 'null', '[]', '{"app":"other","items":[]}', JSON.stringify(damaged)]) {
      await restore(bad);
      await status.filter({ hasText: 'Nothing was changed' }).waitFor();
      assert.deepEqual(await stored(), current);
    }

    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.click('#backup');
    assert.match(await status.textContent(), /no expenses to save/);
    await restore(backup);
    await status.filter({ hasText: `Restored ${before.length} expenses.` }).waitFor();
    assert.deepEqual(await stored(), before, 'a new phone gets everything back');

    // On a phone, the copy goes to the share sheet.
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mobile = await phone.newPage();
    await mobile.addInitScript(() => {
      navigator.canShare = () => true;
      navigator.share = async data => { window.shared = data.files[0].name; };
    });
    await mobile.goto(page.url());
    await mobile.setInputFiles('#file', { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from(backup) });
    await mobile.locator('#list .row, #empty:visible').first().waitFor();
    await mobile.locator('#backup-status', { hasText: 'Restored' }).waitFor();
    await mobile.click('#backup');
    await mobile.locator('#backup-status', { hasText: 'Shared a copy' }).waitFor();
    assert.match(await mobile.evaluate(() => window.shared), /^expenses-backup-.*\.txt$/);

    await page.evaluate(() => localStorage.setItem('expenses.v1', 'broken'));
    await page.reload();
    await add('5', 'Others');
    assert.match(await page.textContent('#error'), /could not be saved/);
    assert.equal(await page.evaluate(() => localStorage.getItem('expenses.v1')), 'broken', 'unreadable data is not overwritten');

    assert.deepEqual(errors, []);
    console.log('All checks passed');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
