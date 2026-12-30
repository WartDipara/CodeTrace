'use strict';
const messages = require('./en.json');
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { capture, scratch } = require('./scratch.cjs');
const optional = process.argv[2] === '--if-available';
const project = path.resolve(optional ? '../G7-client' : process.argv[2] || '../G7-client');
const server = path.resolve(project, '../G7-server');
const product = process.argv[3] && path.resolve(process.argv[3]);
const errors = [];
async function main() {
  if (optional && (!fs.existsSync(project) || !fs.existsSync(server))) {
    console.log('SKIP G7 desktop integration requires adjacent G7-client and G7-server projects.');
    return;
  }
  const user = path.join(scratch, 'profile');
  fs.mkdirSync(user);
  const launch = () =>
    electron.launch({
      executablePath: product || require('electron'),
      args: [...(product ? [] : ['.']), '--force-device-scale-factor=1', '--project=' + project],
      env: { ...process.env, CT_STUDIO_TEST: '1', CT_TEST_DATA: user },
      timeout: 25000,
    });
  let app = await launch();
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.stack);
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
    page.setDefaultTimeout(8000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1560, 950));
    await page.waitForSelector('#preview:visible,dialog[open]', { timeout: 30000 });
    if (await page.locator('dialog[open]').count())
      throw Error(await page.locator('#dialogContent').innerText());
    assert.equal(await page.locator('#rootName').innerText(), 'G7-client');
    assert.equal(await page.locator('.card').count(), 0);
    assert.ok(await page.locator('#outline .item').filter({ hasText: 'assets' }).count());
    await page.click('#scan');
    await page.waitForSelector('.card.root', { timeout: 30000 });
    assert.equal(await page.locator('.card.root .name').innerText(), 'G7-client');
    await capture(page, 'single');
    await page.fill('#query', 'renameOffline');
    await page.locator('.result').first().click();
    await page.click('#clear');
    await page.waitForSelector('#L32 mark');
    await capture(page, 'studio');
    assert.match(await page.locator('#symbolInfo').innerText(), /renameOffline/);
    console.log('PASS: import, initial selected definition');
    const stretch = async (selector) => {
      const part = page.locator(selector);
      const grip = part.locator('.grip');
      const p = await grip.boundingBox(),
        before = await part.boundingBox();
      await page.mouse.move(p.x + p.width * 0.6, p.y + p.height * 0.6);
      await page.mouse.down();
      await page.mouse.move(p.x + 75, p.y + 52, { steps: 6 });
      await page.mouse.up();
      const after = await part.boundingBox();
      assert.ok(
        after.width > before.width + 34 && after.height > before.height + 21,
        selector + ' did not grow',
      );
      await grip.dblclick();
      assert.ok(Math.abs((await part.boundingBox()).width - before.width) < 2);
    };
    await stretch('.card.root');
    await stretch('.file-frame[data-file$="PlayerDataMgr.ts"]');
    assert.ok(
      await page
        .locator('.kindLabel')
        .evaluateAll((labels) =>
          labels.every((el) => el.scrollHeight < 26 && el.clientWidth >= el.scrollWidth),
        ),
    );
    await page.click('#fileFrames');
    assert.equal(await page.locator('.file-frame').count(), 0);
    await page.click('#fileFrames');
    console.log('PASS: adaptive headers, node/frame resize, restore and group toggle');
    await page.locator('.card').filter({ hasText: '_save()' }).dblclick();
    await page.waitForSelector('#L50 mark');
    assert.match(await page.locator('#symbolInfo').innerText(), /_save/);
    await page.locator('.card.root').dblclick();
    await page.waitForSelector('#L32 mark');
    await page.click('#usageTab');
    await page
      .locator('.usage')
      .filter({ hasText: 'ProfilePanel.ts' })
      .filter({ hasText: 'L51' })
      .first()
      .click();
    await page.waitForSelector('#L51.focus mark');
    assert.equal(await page.locator('#L51.focus mark').first().innerText(), 'renameOffline');
    console.log('PASS: double click + jump to caller and exact token');
    await page.locator('.card.root').dblclick();
    await page.click('#more');
    await page.waitForSelector('#cards .card:not(.root)');
    const containment = await page.evaluate(() =>
      [...document.querySelectorAll('#cards .card')].every((card) => {
        const a = card.getBoundingClientRect();
        const frame = [...document.querySelectorAll('.file-frame')].find(
          (el) => el.dataset.file === card.dataset.file,
        );
        if (!frame) return false;
        const b = frame.getBoundingClientRect();
        return a.left >= b.left && a.top >= b.top && a.right <= b.right && a.bottom <= b.bottom;
      }),
    );
    assert.ok(containment);
    assert.equal(await page.locator('.file-frame[data-file$="ProfilePanel.ts"]').count(), 1);
    await capture(page, 'deep');
    assert.ok(await page.locator('.card').filter({ hasText: 'render()' }).count());
    await page.locator('.card').filter({ hasText: 'render()' }).first().dblclick();
    await page.waitForSelector('#L71 mark');
    await page.click('#reroot');
    await page.click('#back');
    await page.fill('#query', messages.renameOffline);
    await page.locator('.result').first().click();
    await page.click('#clear');
    await page.waitForSelector('#L32 mark');
    await page.locator('#scope').selectOption('tree');
    assert.ok(Number(await page.locator('#usageCount').innerText()) >= 8);
    await page.locator('#scope').selectOption('node');
    await page.fill('#query', 'UIDef.ts');
    await page.locator('.result').filter({ hasText: messages.script }).first().click();
    await page.click('#clear');
    const colors = await page.evaluate(() =>
      ['enum', 'interface', 'function'].map((k) =>
        document.querySelector('.card[data-kind="' + k + '"]')?.style.getPropertyValue('--tint'),
      ),
    );
    assert.ok(colors.every(Boolean) && new Set(colors).size === 3, JSON.stringify(colors));
    await capture(page.locator('#viewport'), 'types');
    await page.fill('#query', messages.renameOffline);
    await page.locator('.result').first().click();
    await page.click('#clear');
    await page.waitForSelector('#L32 mark');
    await page.click('#closePanel');
    await page.waitForSelector('#inspector', { state: 'hidden' });
    await page.locator('.card.root').dblclick();
    await page.waitForSelector('#inspector:visible');
    console.log('PASS: recursive graph, focus, search, scope and panel');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 700));
    await page.waitForFunction(() => window.innerWidth <= 1080);
    await capture(page, 'compact');
    assert.ok(
      await page.evaluate(
        () => document.querySelector('#bar').scrollWidth <= document.querySelector('#workspace').clientWidth,
      ),
    );
    await page.click('#refresh');
    await page.waitForSelector('#progress:not([hidden])');
    await page.click('#cancel');
    await page.waitForSelector('#progress[hidden]', { state: 'attached' });
    assert.equal(await page.locator('#L32.focus').count(), 1);
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, project);
    await page.click('#open');
    await page.waitForSelector('dialog[open]');
    assert.match(await page.locator('#dialogContent').innerText(), new RegExp(messages.overlap));
    await page.click('#dismiss');
    assert.ok(await page.locator('#L32.focus').count());
    console.log('PASS: cancellation, duplicate folder recovery and compact layout');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1560, 950));
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, server);
    await page.click('#open');
    await page.waitForSelector('#preview:visible');
    assert.match(await page.locator('#rootName').innerText(), new RegExp(messages.virtualRoot));
    await capture(page, 'preview');
    const manifest = path.join(user, 'pair.ctstudio');
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: p });
    }, manifest);
    await page.click('#saveWorkspace');
    await page.waitForFunction(
      (expected) => document.getElementById('notice').textContent.includes(expected),
      messages.savedWorkspace,
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(manifest, 'utf8')).directories.map((x) => path.resolve(user, x)),
      [project, server],
    );
    await page.click('#discard');
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, manifest);
    await page.click('#loadWorkspace');
    await page.waitForSelector('#preview:visible');
    assert.match(await page.locator('#rootName').innerText(), new RegExp(messages.virtualRoot));
    console.log('PASS: save and reload workspace manifest outside source folders');
    await page.click('#scan');
    await page.waitForSelector('#preview[hidden]', { state: 'attached', timeout: 30000 });
    await page.waitForSelector('#progress[hidden]', { state: 'attached', timeout: 30000 });
    await page.waitForSelector('.card.root[data-id="workspace"]');
    assert.equal(await page.locator('.card.root').getAttribute('data-id'), 'workspace');
    assert.deepEqual(await page.locator('.card:not(.root) .name').allInnerTexts(), [
      'G7-client',
      'G7-server',
    ]);
    await capture(page, 'workspace');
    await page.fill('#query', 'main.go');
    await page.locator('.result').first().click();
    await page.waitForSelector('#source .ln');
    assert.match(await page.locator('#filePath').innerText(), /G7-server/);
    await page.click('#manage');
    await page.locator('#projects .icon').nth(1).click();
    await page.waitForFunction(() => document.querySelector('#rootName').textContent === 'G7-client');
    await page.click('#scan');
    await page.waitForSelector('#preview[hidden]', { state: 'attached', timeout: 30000 });
    assert.equal(await page.locator('.card.root .name').innerText(), 'G7-client');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: preview, virtual root, both children, Go source and single-root restoration');
  } catch (err) {
    const page = app.windows()[0];
    if (page) await capture(page, 'failure', true).catch(() => {});
    throw err;
  } finally {
    await app.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
