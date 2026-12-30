'use strict';
const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { Model } = require('../ui/model.js'),
  Atlas = require('../ui/atlas.js');
const { arrange } = require('../ui/layout.js'),
  { route } = require('../ui/routes.js');

test('One outlet to four file frames shares a monotone vertical trunk after resize and reversal', () => {
  for (const framed of [true, false])
    for (const dir of [1, -1]) {
      const parent = { id: 'account', key: 'r', w: 320, h: 116, level: 0, x: 0, y: 0, dir: 0 };
      const files = Array.from({ length: 4 }, (_, i) => ({
        id: 'java' + i,
        key: 'k' + i,
        group: 'java' + i,
        level: 1,
        dir,
        w: i === 2 ? 393 : 188,
        h: 84 + i * 12,
        y: i * 110,
      }));
      const tree = { items: [parent, ...files], sides: [] };
      const dims = new Map();
      for (let pass = 0; pass < 2; pass++) {
        const area = arrange(tree, framed, dims);
        const edges = files.map((p) => ({
          a: dir === 1 ? parent : p,
          b: dir === 1 ? p : parent,
          trunk: parent,
          k: 'contains',
        }));
        const paths = route(edges, area.groups);
        const lanes = new Set();
        for (const edge of paths) {
          const points = dir === 1 ? edge.points : [...edge.points].reverse();
          assert.equal(edge.skip, false);
          assert.equal(points.length, 4);
          lanes.add(points[1][0]);
          assert.equal(points[1][0], points[2][0]);
          assert.equal(points[0][1], parent.y);
          for (let i = 1; i < points.length; i++) assert.ok(dir * (points[i][0] - points[i - 1][0]) >= 0);
        }
        assert.equal(lanes.size, 1);
        parent.w += 132;
        files[1].h += 122;
        dims.set('frame:java2', { w: 530, h: 300 });
      }
    }
});
test('Skip links turn outside obstacles and avoid unrelated cards', () => {
  const a = { x: 0, y: 0, w: 200, h: 82 },
    b = { x: 680, y: 0, w: 180, h: 120 },
    g = { x: 360, y: 0, w: 250, h: 210 };
  const [edge] = route([{ a, b }], [a, g, b]);
  assert.ok(edge.skip);
  assert.equal(edge.points.length, 6);
  assert.ok(edge.points[2][0] < 235 && edge.points[3][0] > 485);
  assert.ok(Math.abs(edge.points[2][1]) > 105);
});
test('Global views do not repeat paths or silently drop files, orphans, or filtered nodes', () => {
  const nodes = [{ id: 'r', name: 'demo', kind: 'project' }],
    edges = [];
  for (let i = 0; i < 1300; i++) {
    const id = 'r/' + i + '.java';
    nodes.push(
      { id, name: i + '.java', kind: 'script', owner: 'r' },
      { id: id + '#m', name: 'run', kind: 'method', owner: id },
    );
  }
  edges.push(
    { a: 'r/0.java#m', b: 'r/1.java#m', k: 'call' },
    { a: 'r/1.java#m', b: 'r/0.java#m', k: 'call' },
  );
  const model = new Model({ rootId: 'r', nodes, edges, refs: [] });
  const idx = Atlas.index(model);
  const v = Atlas.dependencies(idx);
  assert.equal(v.files, 1300);
  const seen = new Set();
  const queue = [v];
  while (queue.length) {
    const view = queue.pop();
    assert.ok(view.items.length <= 24);
    for (const p of view.items) {
      if (!p.group) {
        assert.ok(!seen.has(p.id));
        seen.add(p.id);
      } else {
        assert.ok(p.files.length < view.files);
        queue.push(Atlas.dependencies(idx, p.files));
      }
    }
  }
  assert.equal(seen.size, idx.files.length);
  const h = Atlas.hierarchy(idx);
  assert.equal(h.total, 2601);
  assert.ok(h.items.length < 110);
  assert.equal(
    h.items.slice(1).reduce((v, p) => v + p.folded, 0),
    2600,
  );
  const names = new Set(['r', 'r/0.java', 'r/0.java#m', 'r/1.java', 'r/1.java#m', 'r/2.java']);
  const small = Atlas.index(model, names),
    smallGraph = Atlas.dependencies(small);
  assert.equal(Atlas.hierarchy(small).items.length, names.size);
  assert.equal(smallGraph.items.length, 3);
  assert.equal(smallGraph.links.length, 2);
  const [p, q] = route(smallGraph.links, smallGraph.area.groups);
  assert.notDeepEqual(p.points, [...q.points].reverse());
});

test('Grouped relationships retain candidate warnings regardless of visit order', () => {
  const nodes = [
    { id: 'r', name: 'root', kind: 'project' },
    ...['a', 'b'].map((id) => ({ id, name: id, kind: 'script', file: id + '.ts', owner: 'r' })),
  ];
  for (const flags of [
    [false, true],
    [true, false],
    [false, false],
  ]) {
    const edges = flags.map((possible) => ({ a: 'a', b: 'b', k: 'call', possible }));
    const model = new Model({ rootId: 'r', nodes, edges, refs: [] });
    for (const relation of [
      model.adjacent('a', 1, 'all')[0],
      Atlas.dependencies(Atlas.index(model)).links[0],
    ]) {
      assert.equal(relation.count, 2);
      assert.equal(relation.possible, flags.some(Boolean));
    }
  }
  assert.equal(
    require('../ui/model.js').alias({
      name: 'render',
      scope: 'ProfilePanel',
      kind: 'method',
      file: 'lib/ProfilePanel.ts',
    }),
    '',
  );
});
