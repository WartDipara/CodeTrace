'use strict';
const messages = require('./en.json');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path'),
  fs = require('node:fs');
const { workspace, preview } = require('../engine/workspace.cjs');
const { Model } = require('../ui/model.js');
const { arrange } = require('../ui/layout.js');
const { scratch: dir } = require('./scratch.cjs');
const a = path.join(dir, 'alpha'),
  b = path.join(dir, 'beta');
const put = (f, text) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
put(path.join(a, 'lib', 'a.md'), 'sample');
put(path.join(b, 'lib', 'a.md'), 'second');
put(path.join(b, 'node_modules', 'skip', 'x.js'), 'throw Error("never run")');
test('Single and virtual roots keep duplicate file names distinct', async () => {
  const first = await workspace([a]),
    both = await workspace([a, b]);
  const left = first.roots[0].id;
  assert.equal(first.rootId, left);
  assert.equal(first.nodes.find((n) => n.id === left).owner, undefined);
  assert.equal(both.rootId, 'workspace');
  assert.deepEqual(
    both.nodes.filter((n) => n.owner === 'workspace').map((n) => n.id),
    both.roots.map((r) => r.id),
  );
  assert.equal(both.nodes.filter((n) => n.name === 'a.md').length, 2);
  assert.equal(both.nodes.filter((n) => n.name === 'x.js').length, 0);
  assert.equal(both.nodes.find((n) => n.id === left + '/lib/a.md').owner, left + '/lib');
  assert.throws(() => preview([a, a]), new RegExp(messages.overlap));
  assert.throws(() => preview([a, dir]), new RegExp(messages.nested));
  assert.equal((await workspace([a])).hash, first.hash);
});
test('Only ancestors terminate recursion and shared descendants remain visible', () => {
  const nodes = ['A', 'B', 'C', 'D'].map((id) => ({ id, kind: 'method', name: id }));
  const edges = ['AB', 'AC', 'BD', 'CD', 'DA'].map(([a, b]) => ({ a, b, k: 'call' }));
  const m = new Model({ nodes, edges, refs: [] });
  const tree = m.tree('A', { direction: 1, depth: 100 });
  assert.equal(tree.items.filter((p) => p.id === 'D').length, 2);
  assert.equal(tree.items.filter((p) => p.loop).length, 2);
  assert.equal(tree.items.length, 7);
  for (const p of tree.items) {
    p.group = p.id === 'A' || p.id === 'B' ? 'one.ts' : 'two.ts';
    p.w = p.id === 'A' ? 364 : 180;
    p.h = 80;
  }
  const layout = arrange(tree, true, new Map([['frame:one.ts', { w: 700, h: 440 }]]));
  assert.equal(layout.frames.length, 2);
  for (const g of layout.frames)
    for (const p of g.items) {
      assert.ok(Math.abs(g.x - p.x) + p.w / 2 <= g.w / 2);
      assert.ok(Math.abs(g.y - p.y) + p.h / 2 <= g.h / 2);
    }
  for (const x of tree.items)
    for (const y of tree.items)
      if (x !== y)
        assert.ok(Math.abs(x.x - y.x) >= (x.w + y.w) / 2 || Math.abs(x.y - y.y) >= (x.h + y.h) / 2);
});
test('Deep chains respect the drawing budget and allow refocusing', () => {
  const nodes = Array.from({ length: 2200 }, (_, i) => ({ id: String(i), name: String(i), kind: 'method' }));
  const edges = nodes.slice(1).map((n, i) => ({ a: String(i), b: n.id, k: 'call' }));
  const m = new Model({ nodes, edges, refs: [] });
  const tree = m.tree('0', { direction: 1, depth: 5000 });
  assert.equal(tree.items.length, 520);
  assert.ok(tree.omitted);
  assert.equal(m.tree('519', { direction: 1, depth: 1 }).items[1].id, '520');
  assert.equal(m.tree('0', { direction: 1, depth: 5000, limit: 3000 }).items.length, 2200);
});
test('TypeScript declarations, separate event channels and recursion are indexed without execution', async () => {
  const p = path.join(dir, 'demo');
  put(path.join(p, 'package.json'), '{"creator":{"version":"3.8.8"}}');
  const src =
    'interface Item { run():void }\nenum Color { Blue, Orange }\n' +
    'class Bus { on(k:string,cb:Function){} emit(k:string){} }\n' +
    'const a=new Bus(), b=new Bus(); function repeat(){repeat()}\n' +
    'a.on("ok",repeat); b.emit("ok"); throw Error("never run");';
  const file = path.join(p, 'assets/A.ts');
  put(file, src);
  const g = await workspace([p]);
  assert.equal(g.nodes.filter((n) => n.kind === 'enum').length, 1);
  assert.equal(g.nodes.filter((n) => n.kind === 'interface').length, 1);
  assert.equal(g.nodes.filter((n) => n.kind === 'event').length, 2);
  assert.equal(g.edges.filter((e) => e.k === 'call' && e.a === e.b).length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), src);
});
test(
  'G7 client and server model includes fields, events, bindings and Go calls',
  { skip: !fs.existsSync('../G7-client') || !fs.existsSync('../G7-server') },
  async () => {
    const g = await workspace(['../G7-client', '../G7-server']);
    const m = new Model(g);
    const idx = require('../ui/atlas.js').index(m);
    const paths = new Map(
      idx.files.map((id) => {
        const project = g.roots.find((r) => id.startsWith(r.id + '/'));
        return [id, project.title + '/' + id.slice(project.id.length + 1)];
      }),
    );
    const pairs = new Set(
      idx.relations.flatMap((e) => {
        const a = paths.get(idx.owner.get(e.a)),
          b = paths.get(idx.owner.get(e.b));
        return a && b && a !== b ? [JSON.stringify([a, b])] : [];
      }),
    );
    const report = require('../engine').reports.report(g);
    const reported = new Set(report.fileRelations.map((r) => JSON.stringify([r.from, r.to])));
    assert.deepEqual(
      [...pairs].filter((pair) => !reported.has(pair)),
      [],
    );
    assert.deepEqual(
      [...reported].filter((pair) => !pairs.has(pair)),
      [],
    );
    const pick = (name, scope) => g.nodes.find((n) => n.name === name && n.scope === scope).id;
    const rename = pick('renameOffline', 'PlayerDataMgr'),
      save = pick('_save', 'ProfilePanel');
    const event = pick('Game.PlayerDataUpdated', 'App.event'),
      render = pick('render', 'ProfilePanel');
    const link = (a, b, k) =>
      assert.ok(
        g.edges.some((e) => e.a === a && e.b === b && e.k === k),
        k,
      );
    link(save, rename, 'call');
    link(rename, event, 'emit');
    link(event, render, 'listen');
    assert.ok(
      g.edges.some(
        (e) =>
          e.k === 'call' &&
          e.b === render &&
          m.nodes.get(e.a).name === 'populate' &&
          e.site.file.endsWith('/MainMenuPanel.ts'),
      ),
    );
    assert.ok(m.evidence(rename).some((r) => r.site.file.endsWith('/ProfilePanel.ts') && r.kind === 'call'));
    assert.ok(g.edges.some((e) => e.k === 'trigger' && e.note === 'saveButton'));
    assert.ok(g.edges.some((e) => e.k === 'call' && e.site.file.endsWith('.go')));
    for (const n of g.nodes) if (n.id !== g.rootId) assert.ok(m.nodes.has(n.owner), n.id);
  },
);
