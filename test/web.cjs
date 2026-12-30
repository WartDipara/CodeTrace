'use strict';
const messages = require('./en.json');
const { chromium } = require('playwright-core');
const { createServer } = require('../web/server.cjs');
const { create, cases } = require('./polyglot.cjs');
const { scratch } = require('./scratch.cjs');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');

async function checkLauncherOutput() {
  const { spawn } = require('node:child_process');
  const child = spawn(process.execPath, [require.resolve('../web/server.cjs')], {
    env: { ...process.env, APPDATA: scratch },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const timeout = setTimeout(() => child.kill(), 15000);
  try {
    let output = '';
    for await (const bytes of child.stdout) {
      assert.ok(
        bytes.every((byte) => byte < 128),
        'Startup output must be ASCII',
      );
      output += bytes.toString('ascii');
      if (output.trim().split('\n').length >= 3) break;
    }
    const [title, url, stop] = output.trim().split(/\r?\n/);
    assert.equal(title, 'CodeTrace Studio - Private local URL. Do not share this link.');
    assert.ok(
      /^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/.test(url),
      'Expected a complete private launch URL',
    );
    assert.equal(stop, 'Press Ctrl+C to stop the server.');
    console.log('PASS plain English startup output, private URL and shutdown instructions');
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null) child.kill();
  }
}
async function test() {
  await checkLauncherOutput();
  const project = create(),
    other = path.join(scratch, 'Other'),
    profile = path.join(scratch, 'web');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'sample.py'), 'def local_source(): return 1\n');
  const { listen, server } = createServer({ dataDir: profile });
  const url = await listen(),
    host = new URL(url).origin;
  let browser, page;
  const errors = [];
  try {
    // Only the static client is public. Filesystem APIs require both a same-origin request and the launch token.
    assert.equal((await fetch(host + '/api', { method: 'POST' })).status, 403);
    assert.equal(
      (
        await fetch(host + '/api', {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + new URL(url).hash.slice(1),
            'Content-Type': 'application/json',
            origin: 'https://unrelated.invalid',
          },
        })
      ).status,
      403,
    );
    assert.equal((await fetch(host + '/engine/workspace.cjs')).status, 404);
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ locale: 'de-DE', viewport: { width: 1510, height: 910 } });
    page.setDefaultTimeout(13000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('#welcome');
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(await page.getAttribute('html', 'lang'), 'en');
    assert.equal((await page.innerText('#start')).trim(), 'Import Project Folder');
    async function pick(button, dir, file) {
      await page.click(button);
      await page.fill('#localPath', dir);
      if (file) await page.fill('#localName', file);
      await page.click('#acceptPath');
    }
    await pick('#start', project);
    await page.waitForSelector('#projects .languages span');
    assert.equal(await page.locator('#projects .languages span').count(), 9);
    await pick('#append', other);
    await page.waitForFunction(() => document.querySelectorAll('#projects>div').length === 2);
    assert.match(await page.innerText('#rootName'), new RegExp(messages.virtualRoot));
    await pick('#saveWorkspace', project, 'forbidden.ctstudio');
    await page.waitForSelector('#modal[open]');
    assert.equal(fs.existsSync(path.join(project, 'forbidden.ctstudio')), false);
    await page.click('#dismiss');
    await pick('#saveWorkspace', scratch, 'pair.ctstudio');
    await page.waitForFunction(
      (expected) => document.getElementById('notice').textContent.includes(expected),
      messages.savedWorkspace,
    );
    const manifest = JSON.parse(fs.readFileSync(path.join(scratch, 'pair.ctstudio'), 'utf8'));
    assert.equal(manifest.directories.length, 2);
    await page.locator('#projects .icon').last().click();
    await page.waitForFunction(() => document.querySelectorAll('#projects>div').length === 1);
    await pick('#loadWorkspace', scratch, 'pair.ctstudio');
    await page.waitForFunction(() => document.querySelectorAll('#projects>div').length === 2);
    await page.click('#scan');
    await page.waitForSelector('.card.root', { timeout: 40000 });
    assert.equal(await page.locator('#language option').count(), 10);
    assert.equal(await page.locator('.card:not(.root)').count(), 2);
    const file = await page.getAttribute('#report', 'title');
    assert.ok(file.startsWith(profile), file);
    const bytes = fs.readFileSync(file, 'utf8');
    const report = JSON.parse(bytes);
    assert.equal(report.projects.length, 2);
    assert.equal(report.guide.kinds.call, 'Calls');
    assert.equal((await page.innerText('#overview')).trim(), 'Overview');
    assert.doesNotMatch(await page.innerText('body'), /[\ufffd\p{Script=Han}]/u);
    assert.equal(Object.keys(report.summary.languages).length, 9);
    console.log('PASS authenticated loopback, preview, two roots, manifest, read-only guard and auto report');
    for (const [lang, caller, callee] of cases) {
      await page.selectOption('#language', lang);
      await page.fill('#query', caller);
      await page.locator('.result').first().click();
      await page.waitForFunction(
        (n) => document.querySelector('#source .ln.focus mark')?.textContent === n,
        caller,
      );
      await page
        .locator('.card:not(.root)')
        .filter({ hasText: callee + '()' })
        .first()
        .dblclick();
      await page.waitForFunction(
        (n) => document.querySelector('#source .ln.focus mark')?.textContent === n,
        callee,
      );
      assert.ok(await page.locator('#source .token').count(), lang);
    }
    await page.selectOption('#language', '');
    await page.click('#newGraph');
    assert.equal(await page.locator('.graph-link').count(), 2);
    await page.click('#overview');
    for (const id of ['dependencies', 'methodGraph', 'hierarchy']) {
      await page.click('#' + id);
      assert.ok(await page.locator('.atlas-card').count());
    }
    await page.click('#report');
    const download = page.waitForEvent('download');
    await page.click('#showReport');
    assert.equal(fs.readFileSync(await (await download).path(), 'utf8'), bytes);
    await pick('#exportReport', scratch, 'manual.json');
    await page.waitForFunction(
      (expected) => document.getElementById('notice').textContent.includes(expected),
      messages.savedReport,
    );
    assert.equal(fs.readFileSync(path.join(scratch, 'manual.json'), 'utf8'), bytes);
    await page.click('#refresh');
    await page.click('#cancel');
    await page.waitForFunction(
      (expected) => document.getElementById('notice').textContent.includes(expected),
      messages.cancelled,
    );
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);

    await page.locator('.graph-link').last().click();
    await page.locator('.remove-graph').last().click();
    assert.equal(await page.locator('.graph-link').count(), 1);

    const sample = path.join(other, 'sample.py');
    fs.writeFileSync(sample, 'def edited_source(): return 42\n');
    // Simulate a single failed source fetch. A retry must query the same committed revision.
    let interrupted = false;
    await page.route('**/api', (route) => {
      const { command, arg } = route.request().postDataJSON();
      if (!interrupted && command === 'source' && arg.file.endsWith('/sample.py')) {
        interrupted = true;
        return route.fulfill({ status: 503 });
      }
      return route.continue();
    });
    async function select(name) {
      await page.fill('#query', name);
      await page.locator('.result').first().click();
    }
    async function highlighted(name) {
      await page.waitForFunction(
        (value) => document.querySelector('#source .ln.focus mark')?.textContent === value,
        name,
      );
    }
    await select('local_source');
    await page.waitForSelector('#modal[open]');
    assert.ok(interrupted);
    await page.click('#dismiss');
    await page.click('#codeTab');
    await highlighted('local_source');
    await page.unroute('**/api');
    console.log('PASS source retry');
    assert.ok((await page.innerText('#source')).includes('return 1'));
    const prior = await page.textContent('#snapshot');
    const moved = other + '-moved';
    fs.renameSync(other, moved);
    await page.click('#refresh');
    await page.waitForSelector('#modal[open]');
    assert.ok(await page.locator('#diagnostics.stale').count());
    assert.equal(await page.textContent('#snapshot'), prior);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);
    await page.click('#dismiss');
    await highlighted('local_source');
    fs.renameSync(moved, other);
    await page.click('#refresh');
    await page.waitForFunction(
      (previous) => document.querySelector('#snapshot').textContent !== previous,
      prior,
    );
    assert.equal(await page.locator('#diagnostics.stale').count(), 0);
    const updated = fs.readFileSync(file, 'utf8');
    assert.notEqual(JSON.parse(updated).snapshotHash, report.snapshotHash);
    await select('edited_source');
    await highlighted('edited_source');
    console.log('PASS restored project after rescan');
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('view-v1:'));
      const view = JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...view, changes: [null] }));
    });
    await page.click('#refresh');
    await page.waitForFunction(() => document.querySelector('#query').value === '');
    await select('edited_source');
    await highlighted('edited_source');
    assert.ok((await page.innerText('#source')).includes('return 42'));
    console.log(
      'PASS retry after an interrupted source read, failed and successful rescans, and damaged view recovery',
    );
    await page.reload();
    await page.waitForSelector('#preview:visible');
    assert.equal(await page.locator('#projects>div').count(), 2);
    assert.deepEqual(errors, []);
    console.log(
      'PASS web nine languages, caller/callee highlight, tabs, three overviews, download, save as, cancel and restore',
    );
  } catch (error) {
    if (page)
      console.error(
        errors,
        await page
          .locator('#dialogContent')
          .textContent({ timeout: 700 })
          .catch(() => ''),
      );
    throw error;
  } finally {
    if (browser) await browser.close();
    server.close();
    server.closeAllConnections();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
