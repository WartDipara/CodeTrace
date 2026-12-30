'use strict';
const messages = require('./en.json');
const { test } = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { workspace } = require('../engine/workspace.cjs');
const { report, encode, target, save, cycles } = require('../engine/report.cjs');
const { scratch } = require('./scratch.cjs');
function fixture() {
  const dir = fs.mkdtempSync(path.join(scratch, 'report-'));
  const src = path.join(dir, 'java-project');
  fs.mkdirSync(src);
  fs.writeFileSync(
    path.join(src, 'App.java'),
    'class App { int use(Calc calc){ /* private-source-marker */ return calc.sum(); } }',
  );
  fs.writeFileSync(path.join(src, 'Calc.java'), 'class Calc { int sum(){return sum();} }');
  fs.writeFileSync(path.join(src, 'Unused.java'), 'class Unused {}');
  fs.writeFileSync(path.join(src, 'info.md'), 'do not include this text');
  return { dir, src };
}
test('AI report reconstructs the graph, includes isolated files and exact cross-file evidence without raw sources', async () => {
  const { src } = fixture(),
    g = await workspace([src]);
  const text = encode(report(g)),
    r = JSON.parse(text);
  assert.equal(r.snapshotHash, g.hash);
  assert.ok(
    !text.includes('private-source-marker') &&
      !text.includes('do not include this text') &&
      !text.includes(JSON.stringify(src).slice(1, -1)),
  );
  assert.equal(r.files.length, 4);
  assert.equal(Object.keys(r.nodes).length, g.nodes.length);
  assert.equal(r.relations.length + g.nodes.length - 1, g.edges.length);
  assert.equal(r.fileRelations.length, 1);
  const pair = r.fileRelations[0];
  assert.equal(pair.from, 'java-project/App.java');
  assert.equal(pair.to, 'java-project/Calc.java');
  assert.deepEqual(pair.kinds, { typeRef: 1, call: 1 });
  assert.equal(pair.candidate, 2);
  const call = pair.relationIds.map((i) => r.relations[i]).find((e) => e.kind === 'call');
  assert.equal(r.nodes[call.from].name, 'use');
  assert.equal(r.nodes[call.to].name, 'sum');
  assert.equal(g.sources[pair.from].slice(call.at.column - 1, call.at.column - 1 + call.at.length), 'sum');
  assert.deepEqual(r.callCycles, [[call.to]]);
  for (const [id, n] of Object.entries(r.nodes)) if (id !== r.root) assert.ok(r.nodes[n.parent]);
});
test('Atomic report saves never modify source directories or replace the previous file on cancellation', async () => {
  const { src, dir } = fixture(),
    g = await workspace([src]);
  const file = target(path.join(dir, 'reports'), g.roots),
    text = encode(report(g));
  await save(file, text, g.roots, { replace: true });
  await save(file, 'invalid', g.roots, { replace: true, current: () => false });
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  await assert.rejects(() => save(file, text, g.roots), { code: 'EEXIST' });
  await assert.rejects(
    () => save(path.join(src, 'sub', 'report.json'), text, g.roots),
    new RegExp(messages.readOnly),
  );
  assert.ok(!fs.existsSync(path.join(src, 'sub')));
  assert.equal(fs.readdirSync(path.dirname(file)).length, 1);
  await save(file, '{}', g.roots, { replace: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
});
test('Cycle analysis is iterative and preserves separate cycles', () => {
  const pairs = Array.from({ length: 15000 }, (_, i) => [i, i + 1]);
  pairs.push([1, 0], [15000, 14999], [8500, 8500]);
  assert.deepEqual(
    cycles(pairs).map((a) => a.length),
    [2, 1, 2],
  );
});
