'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const assert = require('node:assert/strict'),
  { test } = require('node:test');
const { workspace, reports } = require('../engine');
const { createSession } = require('../host/session.cjs');
const engineMessages = require('../engine/en.json');
const { fixture, scratch } = require('./scratch.cjs');

function openSession(root, dataDir = fixture({})) {
  const session = createSession({ initial: [root], dataDir });
  const events = [];
  async function send(command, arg) {
    const start = events.length;
    await session.dispatch(command, arg, (type, value) => events.push({ type, value }));
    return events.length > start ? events.at(-1) : null;
  }
  return { session, send, events };
}

test('Concurrent edits, renames, removals and additions invalidate incomplete scans', async () => {
  for (const operation of ['edit', 'rename', 'remove', 'add']) {
    const root = fixture({ 'a.md': 'original' });
    const file = path.join(root, 'a.md'),
      other = path.join(root, 'b.md');
    const before = await workspace([root]);
    let changed = false;
    await assert.rejects(
      workspace([root], (stage) => {
        if (stage !== engineMessages.checkingFiles) return;
        changed = true;
        if (operation === 'edit') {
          const { atime, mtime } = fs.statSync(file);
          fs.writeFileSync(file, 'modified');
          fs.utimesSync(file, atime, mtime);
        }
        if (operation === 'rename') fs.renameSync(file, other);
        if (operation === 'remove') fs.unlinkSync(file);
        if (operation === 'add') fs.writeFileSync(other, 'new');
      }),
      (error) =>
        error.message.includes(
          operation === 'edit' ? engineMessages.sourceChanged : engineMessages.inventoryChanged,
        ),
    );
    assert.ok(changed);
    const after = await workspace([root]);
    assert.notEqual(before.hash, after.hash);
    assert.equal(after.nodes.length, 1 + fs.readdirSync(root).length);
    assert.deepEqual(
      Object.keys(after.sources).map((file) => path.basename(file)),
      fs.readdirSync(root).sort(),
    );
  }
});

test('Line endings, a byte order mark and Unicode preserve source ranges across interrupted edits', async () => {
  const body = require('./en.json').pythonUnicode;
  const root = fixture({
    'main.py': '\uFEFF' + body.replaceAll('\n', '\r\n'),
    'mathlib.py': 'def sum(a,b): return a+b\n',
  });
  const file = path.join(root, 'main.py');
  for (const ending of ['\r\n', '\n']) {
    fs.writeFileSync(file, '\uFEFF' + body.replaceAll('\n', ending));
    const g = await workspace([root]);
    const { site } = g.edges.find((e) => e.k === 'call');
    const text = g.sources[site.file];
    assert.equal(text, body.replaceAll('\n', ending));
    assert.equal(text.split(ending)[site.at - 1].slice(site.col, site.col + site.len), 'add');
    fs.writeFileSync(file, 'def fromPython(:\n');
    const partial = await workspace([root]);
    assert.ok(partial.issues.some((d) => d.file.endsWith('/main.py')));
    assert.ok(!partial.edges.some((e) => e.k === 'call'));
  }
});

test('Malformed Cocos files and duplicate UUIDs identify the offending resource', async () => {
  const manifest = JSON.stringify({ creator: { version: '3.8.8' } });
  for (const [files, reason] of [
    [{ 'assets/test.scene': '[{' }, 'assets/test.scene'],
    [{ 'assets/test.prefab': '{}' }, 'assets/test.prefab'],
    [{ 'assets/test.png.meta': '{' }, 'assets/test.png.meta'],
    [
      { 'assets/a.png.meta': '{"uuid":"abc"}', 'assets/b.png.meta': '{"uuid":"abc"}' },
      engineMessages.duplicateUuid,
    ],
  ]) {
    const root = fixture({ 'package.json': manifest, ...files });
    await assert.rejects(workspace([root]), (error) => error.message.includes(reason));
  }
});

test('A failed rescan keeps committed sources and report until a new revision succeeds', async () => {
  const root = fixture({ 'a.md': 'old' });
  const { session, send } = openSession(root);
  await send('init');
  const first = (await send('scan')).value;
  const previous = fs.readFileSync(first.reportPath, 'utf8');
  const source = { revision: first.revision, file: first.roots[0].title + '/a.md' };
  const moved = root + '-moved';
  fs.renameSync(root, moved);
  assert.equal((await send('rescan')).type, 'failed');
  assert.equal(session.busy, false);
  assert.equal(await session.dispatch('source', source), 'old');
  assert.equal(fs.readFileSync(first.reportPath, 'utf8'), previous);
  fs.renameSync(moved, root);
  fs.writeFileSync(path.join(root, 'a.md'), 'new');
  const next = (await send('rescan')).value;
  assert.ok(next.revision > first.revision);
  assert.equal(await session.dispatch('source', source), null);
  assert.equal(await session.dispatch('source', { ...source, revision: next.revision }), 'new');
  assert.equal(session.reportFor(first.revision), null);
  assert.equal(JSON.parse(fs.readFileSync(first.reportPath, 'utf8')).snapshotHash, next.hash);
});

test('Neither recents nor reports can create directories under source roots through a junction', async () => {
  const root = fixture({ 'untouched.md': 'keep' });
  const alias = path.join(scratch, 'linked-project');
  fs.symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  for (const location of [root, alias]) {
    const { send, events } = openSession(root, path.join(location, 'hidden', 'settings'));
    await send('init');
    const result = await send('scan');
    assert.equal(result.type, 'ready');
    assert.ok(result.value.reportError.includes(engineMessages.readOnly));
    assert.ok(events.some((e) => e.type === 'notice'));
    assert.equal((await send('saveWorkspace', path.join(location, 'test.ctstudio'))).type, 'failed');
    assert.deepEqual(fs.readdirSync(root), ['untouched.md']);
  }
});

test('Invalid manifests and duplicate roots leave the previous preview usable and protected', async () => {
  const root = fixture({ 'a.md': 'file' }),
    extra = fixture({});
  const { send } = openSession(root);
  await send('init');
  const { revision } = (await send('scan')).value;
  const file = path.join(scratch, 'invalid.ctstudio');
  for (const value of [
    '{',
    'null',
    '{}',
    '{"schema":1,"directories":[null]}',
    '{"schema":1,"directories":[""]}',
    JSON.stringify({ schema: 1, directories: [root, root] }),
    ' '.repeat(1024 * 1024 + 1),
  ]) {
    fs.writeFileSync(file, value);
    assert.equal((await send('loadWorkspace', file)).type, 'failed');
  }
  const preview = await send('pick', [extra]);
  assert.equal(preview.value.roots.length, 2);
  const output = path.join(extra, 'report.json');
  const blocked = await send('exportReport', { file: output, revision });
  assert.ok(blocked.value.includes(engineMessages.readOnly));
  assert.ok(!fs.existsSync(output));
  await send('discard');
  const destination = path.join(scratch, 'saved.ctstudio');
  await send('saveWorkspace', destination);
  assert.equal(JSON.parse(fs.readFileSync(destination, 'utf8')).directories.length, 1);
  assert.equal((await send('saveWorkspace', destination)).type, 'failed');
});

test('A blocked report directory preserves the in-memory report and permits exclusive manual export', async () => {
  const root = fixture({ 'note.md': 'saved' }),
    profile = fixture({ reports: 'occupied' });
  const { send, session } = openSession(root, profile);
  await send('init');
  const ready = await send('scan');
  assert.equal(ready.type, 'ready');
  const { revision, reportError, reportPath, hasReport } = ready.value;
  assert.ok(reportError && hasReport && !reportPath);
  const { reportText, roots } = session.reportFor(revision);
  const file = path.join(profile, 'manual.json');
  await send('exportReport', { revision, file });
  assert.equal(fs.readFileSync(file, 'utf8'), reportText);
  const dest = path.join(profile, 'concurrent.json');
  const results = await Promise.allSettled(
    ['first', 'second'].map((text) => reports.save(dest, text, roots)),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'EEXIST');
  assert.equal(fs.readFileSync(dest, 'utf8'), results[0].status === 'fulfilled' ? 'first' : 'second');
  assert.ok(!fs.readdirSync(profile).some((name) => name.endsWith('.tmp')));
});
