'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const assert = require('node:assert/strict'),
  { test } = require('node:test');
const root = path.resolve(__dirname, '..');

test('Application resources are English, complete and safe for legacy terminal encodings', () => {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const catalogs = { engine: ['engine'], host: ['host', 'desktop', 'web'], ui: ['ui'], test: ['test'] };
  for (const [catalog, dirs] of Object.entries(catalogs)) {
    const expected = JSON.parse(decoder.decode(fs.readFileSync(path.join(root, catalog, 'en.json'))));
    const used = new Set();
    if (catalog !== 'test')
      for (const [key, value] of Object.entries(expected))
        assert.match(value, /^[\x20-\x7e\r\n]+$/, catalog + '/' + key);
    for (const dir of dirs) {
      const base = path.join(root, dir);
      for (const file of fs.readdirSync(base, { recursive: true })) {
        if (
          !/\.(?:[mc]?js|tsx?|go|html|css|cmd|json)$/.test(file) ||
          file.split(path.sep).includes('node_modules')
        )
          continue;
        const text = decoder.decode(fs.readFileSync(path.join(base, file)));
        assert.doesNotMatch(text, /[\p{Script=Han}\ufffd]/u, file);
        if (file.endsWith('.cmd'))
          assert.ok(
            Buffer.from(text).every((byte) => byte < 128),
            file,
          );
        for (const [, key] of text.matchAll(/\bmessages\.(\w+)/g)) used.add(key);
      }
    }
    for (const key of used)
      assert.ok(typeof expected[key] === 'string' && expected[key].trim(), catalog + '/' + key);
    assert.deepEqual(
      Object.keys(expected).filter((key) => !used.has(key)),
      [],
      catalog,
    );
  }
});

test('English report labels preserve UTF-8 file names, identifiers and source text', async () => {
  const { fixture } = require('./scratch.cjs');
  const { workspace, reports } = require('../engine');
  const file = 'caf\u00e9/\u5de5\u5177.ts';
  const source =
    'function \u8bfb\u53d6() { return "\ud83c\udf3f"; }\nfunction read() { return \u8bfb\u53d6(); }\n';
  const snapshot = await workspace([fixture({ [file]: '\ufeff' + source })]);
  const fullName = snapshot.roots[0].title + '/' + file;
  assert.equal(snapshot.sources[fullName], source);
  const data = JSON.parse(reports.encode(reports.report(snapshot)));
  assert.equal(data.guide.kinds.call, 'Calls');
  assert.ok(Object.values(data.guide.kinds).every((value) => /^[a-z ]+$/i.test(value)));
  assert.ok(data.files.some((f) => f.path === fullName));
  const call = data.relations.find((r) => r.kind === 'call');
  assert.equal(data.nodes[call.to].name, '\u8bfb\u53d6');
  assert.equal(
    source.split('\n')[call.at.line - 1].slice(call.at.column - 1, call.at.column - 1 + call.at.length),
    data.nodes[call.to].name,
  );
});
