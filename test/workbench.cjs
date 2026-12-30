'use strict';
const messages = require('./en.json');
const { _electron: electron } = require('playwright-core');
const { productName, version } = require('../package.json');
const path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const { capture, scratch } = require('./scratch.cjs');
function projectFixture() {
  const base = path.join(scratch, 'workbench'),
    dir = path.join(base, 'src/main/java/account');
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    Account: 'record Account(int value) {}',
    AccountService:
      'class AccountService { Account createAccount(){ return new Account(0); } Account findById(){return null;} }',
    AccountController:
      'class AccountController { AccountService service; void CreateAccount(CreateAccountRequest form){ service.createAccount(); } Account getAccount(){return service.findById();} }',
    CreateAccountRequest: 'record CreateAccountRequest(String name) {}',
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name + '.java'), text);
  fs.writeFileSync(path.join(base, 'App.java'), 'class App { void start(){External.run();} }');
  fs.writeFileSync(path.join(base, 'Test.java'), 'class Test {}');
  return base;
}
async function run() {
  const project =
    process.argv[2] && process.argv[2] !== '-' ? path.resolve(process.argv[2]) : projectFixture();
  const exe = process.argv[3] && path.resolve(process.argv[3]);
  const user = path.join(scratch, productName),
    previous = path.join(scratch, 'CocosTrace Studio', 'recent.json');
  fs.mkdirSync(user);
  fs.mkdirSync(path.dirname(previous));
  const original = JSON.stringify({ recents: [project], paths: [project] });
  fs.writeFileSync(previous, original);
  const app = await electron.launch({
    executablePath: exe || require('electron'),
    args: [...(exe ? [] : ['.']), '--force-device-scale-factor=1'],
    env: { ...process.env, CT_STUDIO_TEST: '1', CT_TEST_DATA: user },
    timeout: 30000,
  });
  let page;
  const errors = [];
  try {
    page = await app.firstWindow();
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.stack);
    });
    page.setDefaultTimeout(16000);
    const resize = (w, h) =>
      app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [w, h]);
    const shot = (name) => capture(page, name);
    await resize(1520, 944);
    await page.waitForSelector('#preview:visible');
    assert.equal(await app.evaluate(({ app }) => app.getName()), productName);
    assert.equal(await page.title(), productName);
    assert.equal(await page.locator('header strong').textContent(), productName);
    assert.equal(await page.locator('#welcome h1').textContent(), productName);
    await page.click('#scan');
    await page.waitForSelector('.card.root');
    assert.equal(fs.readFileSync(previous, 'utf8'), original);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(user, 'recent.json'), 'utf8')).paths, [project]);
    await page.click('#help');
    await page.waitForSelector('dialog[open]');
    assert.equal(
      await page.locator('#modalTitle').innerText(),
      messages.helpHeading + ' ' + productName + ' ' + version,
    );
    await page.click('#dismiss');
    const auto = await page.locator('#report').getAttribute('title');
    assert.ok(auto.startsWith(user), auto);
    const bytes = fs.readFileSync(auto, 'utf8'),
      report = JSON.parse(bytes);
    assert.equal(report.format, 'codetrace.graph');
    assert.equal(report.productName, productName);
    assert.equal(report.studioVersion, version);
    assert.equal(report.summary.languages.java, 6);
    assert.equal(report.fileRelations.length, 4);
    assert.equal(report.relations.filter((e) => e.kind === 'call').length, 3);
    await page.fill('#query', 'account');
    await page.locator('.result').filter({ hasText: messages.folder }).first().click();
    await page.click('#clear');
    await page.click('#closePanel');
    await page.waitForFunction(() => document.querySelectorAll('.file-frame').length === 4);
    assert.equal(await page.locator('.file-frame').count(), 4);
    const trunks = await page
      .locator('.wire path:first-of-type')
      .evaluateAll((paths) => paths.map((p) => p.getAttribute('d').split(' Q')[0]));
    assert.equal(trunks.length, 4);
    assert.equal(new Set(trunks).size, 1);
    await shot('account-wires');
    await page.click('#out');
    const percent = await page.locator('#percent').innerText();
    await page
      .locator('.card')
      .filter({ hasText: 'AccountService.java' })
      .first()
      .click({ modifiers: ['Control'] });
    assert.equal(await page.locator('.graph-tab').count(), 2);
    assert.equal(await page.locator('.card.root .name').innerText(), 'AccountService.java');
    await page.locator('.card.root').dblclick();
    await page.waitForSelector('#source .ln');
    await page.click('#more');
    const depth = await page.locator('#depth').innerText();
    await page.locator('.graph-link').first().click();
    await page.waitForFunction((value) => document.querySelector('#percent').innerText === value, percent);
    assert.equal(await page.locator('#percent').innerText(), percent);
    assert.equal(await page.locator('.card.root .name').innerText(), 'account');
    await page.click('#overview');
    assert.equal(await page.locator('.module-card').count(), 6);
    assert.equal(await page.locator('.wire').count(), 4);
    await shot('account-overview');
    await page.click('#hierarchy');
    assert.equal(await page.locator('.hier-card').count(), report.summary.nodes);
    await page
      .locator('.hier-card')
      .filter({ hasText: /^account$/ })
      .first()
      .dblclick();
    await page.waitForSelector('#atlasUp:visible');
    await page.click('#atlasHome');
    assert.equal(await page.locator('.hier-card').count(), report.summary.nodes);
    await page.click('#percent');
    await page.waitForSelector('#minimap:visible');
    const before = await page.locator('#world').getAttribute('style');
    await page.locator('#minimap').click({ position: { x: 120, y: 44 } });
    assert.notEqual(await page.locator('#world').getAttribute('style'), before);
    await page.click('#methodGraph');
    assert.equal(await page.locator('.wire').count(), 3);
    await shot('account-methods');
    await page.locator('.symbol-row').filter({ hasText: 'getAccount()' }).dblclick();
    await page.waitForFunction(
      () => document.querySelector('#source .ln.focus mark.current')?.textContent === 'getAccount',
    );
    await page.click('#reportTab');
    await page.waitForSelector('#reportDock:visible');
    await shot('account-report');
    const copy = path.join(user, 'manual.json');
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: p });
    }, copy);
    await page.click('#exportReport');
    await page.waitForFunction(
      (expected) => document.querySelector('#notice').textContent.includes(expected),
      messages.savedReport,
    );
    assert.equal(fs.readFileSync(copy, 'utf8'), bytes);
    await page.click('#issuesTab');
    await page.waitForSelector('#issueDock .usage');
    await page.click('#inspectTab');
    assert.equal(await page.locator('#source .ln.focus mark.current').innerText(), 'getAccount');
    await page.locator('.graph-link').last().click();
    assert.equal(await page.locator('#depth').innerText(), depth);
    assert.equal(await page.locator('.card.root .name').innerText(), 'AccountService.java');
    await page.click('#overview');
    await page.waitForSelector('#methodGraph.active');
    await page.waitForFunction(
      () => document.querySelector('#source .ln.focus mark.current')?.textContent === 'getAccount',
    );
    await resize(1060, 680);
    await page.waitForFunction(() => window.innerWidth <= 1060);
    assert.ok(
      await page.evaluate(() =>
        ['documents', 'bar', 'dockTabs'].every((id) => {
          const e = document.getElementById(id);
          return e.scrollWidth <= e.clientWidth + 1;
        }),
      ),
    );
    await page.locator('.graph-link').first().click();
    await page.locator('.remove-graph').last().click();
    assert.equal(await page.locator('.graph-tab').count(), 1);
    await page.click('#newGraph');
    assert.equal(await page.locator('.graph-tab').count(), 2);
    await page.keyboard.press('Control+w');
    assert.equal(await page.locator('.graph-tab').count(), 1);
    await page.keyboard.press('Control+b');
    await page.waitForSelector('#explorer[hidden]', { state: 'attached' });
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#explorer:visible');
    assert.deepEqual(errors, []);
    console.log(
      'PASS - automatic JSON, save as, shared trunk, three global views, minimap, graph tabs, dock panels and narrow layout',
    );
  } catch (e) {
    if (page) await capture(page, 'workbench-failure', true).catch(() => {});
    throw e;
  } finally {
    await app.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
