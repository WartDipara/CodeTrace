'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { create, cases } = require('./polyglot.cjs');
const { capture, scratch } = require('./scratch.cjs');

async function main() {
  const project = create();
  const product = process.argv[2] && path.resolve(process.argv[2]);
  const user = path.join(scratch, 'profile');
  fs.mkdirSync(user);
  const app = await electron.launch({
    executablePath: product || require('electron'),
    args: [...(product ? [] : ['.']), '--force-device-scale-factor=1', '--project=' + project],
    env: { ...process.env, CT_STUDIO_TEST: '1', CT_TEST_DATA: user },
    timeout: 25000,
  });
  const errors = [];
  let page;
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.stack);
    });
    page.setDefaultTimeout(8000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1510, 910));
    await page.waitForSelector('#preview:visible,dialog[open]', { timeout: 25000 });
    assert.equal(await page.locator('#projects .languages span').count(), 9);
    await page.click('#scan');
    await page.waitForSelector('.card.root,dialog[open]', { timeout: 30000 });
    if (await page.locator('dialog[open]').count())
      throw Error(await page.locator('#dialogContent').innerText());
    assert.equal(await page.locator('#language option').count(), 10);
    for (const [lang, caller, callee, file, alias] of cases) {
      await page.selectOption('#language', lang);
      await page.fill('#query', caller);
      await page.locator('.result').first().click();
      await page.waitForFunction(
        (n) => document.querySelector('#source .ln.focus mark')?.textContent === n,
        caller,
      );
      assert.ok((await page.locator('#source mark').allTextContents()).includes(alias || callee), lang);
      const target = page
        .locator('.card:not(.root)')
        .filter({ hasText: callee + '()' })
        .first();
      await target.dblclick();
      await page.waitForFunction((f) => document.querySelector('#filePath').textContent.includes(f), file);
      await page.waitForFunction(
        (n) => document.querySelector('#source .ln.focus mark')?.textContent === n,
        callee,
      );
      assert.ok(await page.locator('#source .token').count(), lang);
      assert.ok((await page.locator('.file-frame').count()) >= 2);
      if (lang === 'python') await capture(page, 'polyglot');
      console.log('PASS', lang, caller, '->', file, callee);
    }
    await page.selectOption('#language', 'python');
    await page.fill('#query', 'fromJava');
    assert.equal(await page.locator('.result').count(), 0);
    await page.click('#diagnostics');
    await page.locator('#issueDock .usage').filter({ hasText: 'other.py' }).first().click();
    await page.waitForSelector('#L2.focus');
    assert.match(await page.locator('#filePath').innerText(), /other\.py/);
    assert.deepEqual(errors, []);
    console.log('PASS isolated search and diagnostics navigation');
  } catch (e) {
    if (page) await capture(page, 'polyglot-failure', true).catch(() => {});
    throw e;
  } finally {
    await app.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
