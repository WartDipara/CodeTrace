'use strict';
const assert = require('node:assert/strict'),
  { test } = require('node:test');
const fs = require('node:fs'),
  path = require('node:path');
const engine = require('@codetrace/engine');
const { createSession } = require('../host/session.cjs');
const { scratch } = require('./scratch.cjs');

test('Independent worker and direct API agree on the snapshot and report', async () => {
  const dir = path.join(scratch, 'standalone');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'lib.py'), 'def f(): return 1\n');
  fs.writeFileSync(path.join(dir, 'main.py'), 'from lib import f\ndef start(): return f()\n');
  const { preview } = await engine.run([dir], { preview: true });
  assert.deepEqual(preview, engine.preview([dir]));
  const progress = [];
  const result = await engine.run([dir], { onProgress: (msg) => progress.push(msg) });
  const direct = await engine.workspace([dir]);
  assert.equal(result.snapshot.hash, direct.hash);
  assert.deepEqual(result.snapshot.edges, direct.edges);
  assert.deepEqual(result.reportSummary, engine.reports.report(direct).summary);
  assert.equal(JSON.parse(result.reportText).snapshotHash, direct.hash);
  assert.ok(progress.length > 1);
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.ok(!Object.keys(require.cache).some((file) => file.startsWith(path.resolve('ui') + path.sep)));
});

test('Sessions isolate source reads and preserve the committed revision on failure and cancellation', async () => {
  const dir = path.join(scratch, 'host');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'app.py');
  const text = 'def local_call(): return 1\n';
  fs.writeFileSync(file, text);
  const a = createSession({ dataDir: path.join(scratch, 'first'), initial: [dir] });
  const b = createSession({ dataDir: path.join(scratch, 'second') });
  const events = [],
    post = (type, value) => events.push({ type, value });
  await a.dispatch('init', null, post);
  await a.dispatch('scan', null, post);
  const ready = events.at(-1).value;
  assert.equal(events.at(-1).type, 'ready');
  assert.ok(!('sources' in ready));
  const ref = { revision: ready.revision, file: 'host/app.py' };
  assert.equal(await a.dispatch('source', ref, post), text);
  assert.equal(await b.dispatch('source', ref, post), null);
  assert.equal(await a.dispatch('source', { ...ref, revision: 100 }, post), null);
  assert.equal(await a.dispatch('source', { ...ref, file: '../app.py' }, post), null);
  const report = fs.readFileSync(ready.reportPath, 'utf8');
  fs.writeFileSync(file, 'def changed(): return 2\n');
  const task = a.dispatch('rescan', null, post);
  await a.dispatch('cancel', null, post);
  await task;
  assert.equal(events.at(-1).type, 'cancelled');
  await a.dispatch('pick', [dir], post);
  assert.equal(events.at(-1).type, 'failed');
  assert.equal(await a.dispatch('source', ref, post), text);
  assert.equal(fs.readFileSync(ready.reportPath, 'utf8'), report);
  await a.dispatch('rescan', null, post);
  assert.equal(events.at(-1).type, 'ready');
  assert.equal(await a.dispatch('source', ref, post), null);
  assert.match(
    await a.dispatch('source', { ...ref, revision: events.at(-1).value.revision }, post),
    /changed/,
  );
  a.dispose();
  b.dispose();
});
