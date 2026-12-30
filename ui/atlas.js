// The global views are projections of the snapshot, independent of the local
// path tree. A symbol belongs to one file even when several paths reach it.
import * as layout from './layout.js';
import { additionalReferences } from '../engine/references.mjs';
const fileKinds = new Set(['script', 'go', 'scene', 'prefab', 'proto', 'asset']);
function index(model, filter) {
  const root = model.data.rootId,
    rows = [],
    files = [],
    owner = new Map(),
    members = new Map(),
    children = new Map();
  const size = new Map();
  const todo = [[root, null]];
  while (todo.length) {
    let [id, file] = todo.pop();
    const n = model.nodes.get(id);
    if (!n || (filter && !filter.has(id))) continue;
    rows.push(id);
    if (fileKinds.has(n.kind) && !n.skip) {
      file = id;
      files.push(id);
      members.set(id, []);
    } else if (file) members.get(file).push(id);
    if (file) owner.set(id, file);
    const kids = (model.children.get(id) || []).filter((x) => !filter || filter.has(x));
    children.set(id, kids);
    for (let j = kids.length - 1; j >= 0; j--) todo.push([kids[j], file]);
  }
  for (let j = rows.length - 1; j >= 0; j--) {
    const id = rows[j];
    size.set(id, 1 + children.get(id).reduce((v, x) => v + size.get(x), 0));
  }
  const fileByPath = new Map(files.map((id) => [model.nodes.get(id).file, id]));
  const relations = model.data.edges.filter((e) => e.k !== 'contains');
  for (const ref of additionalReferences(model.data)) {
    const source = fileByPath.get(ref.site.file);
    if (source && owner.has(ref.target) && owner.get(ref.target) !== source)
      relations.push({ a: source, b: ref.target, k: 'ref' });
  }
  return { model, root, files, owner, members, children, size, relations };
}
// Prefer directory boundaries. Flat directories are partitioned into named
// ranges so that every file remains reachable through a bounded number of clicks.
function partition(idx, ids, max) {
  const nodes = idx.model.nodes;
  const bucket = (files) => {
    if (files.length === 1) return { id: files[0], files };
    const parents = [];
    for (let n = nodes.get(files[0]); n; n = nodes.get(n.owner)) parents.push(n.id);
    const id =
      parents.find((id) => files.every((f) => f.startsWith(id + '/') || id === idx.root)) || idx.root;
    return { id, files };
  };
  if (ids.length <= max) return ids.map((id) => bucket([id]));
  const list = [bucket(ids)];
  for (;;) {
    const g = list
      .filter((g) => g.files.length > 1 && !g.locked)
      .sort((a, b) => b.files.length - a.files.length)[0];
    if (!g) break;
    const children = new Map();
    for (const f of g.files) {
      let n = nodes.get(f);
      while (n.owner && n.owner !== g.id) n = nodes.get(n.owner);
      if (!children.has(n.id)) children.set(n.id, []);
      children.get(n.id).push(f);
    }
    if (children.size > 1 && list.length - 1 + children.size <= max) {
      list.splice(list.indexOf(g), 1, ...[...children.values()].map(bucket));
    } else if (list.length === 1) {
      const groups = [],
        batch = Math.ceil(ids.length / max);
      for (let i = 0; i < ids.length; i += batch) {
        const sub = bucket(ids.slice(i, i + batch));
        if (sub.files.length > 1) sub.range = [i + 1, Math.min(i + batch, ids.length)];
        groups.push(sub);
      }
      return groups;
    } else g.locked = true;
  }
  return list;
}
function position(cards, links) {
  const pending = new Set(),
    incoming = new Map(),
    adj = new Map();
  for (const p of cards) {
    incoming.set(p, new Set());
    adj.set(p, new Set());
    p.col = 0;
  }
  for (const { a, b } of links) {
    pending.add(a);
    pending.add(b);
    incoming.get(b).add(a);
    adj.get(a).add(b);
  }
  const loose = cards.filter((p) => !pending.has(p)),
    connected = cards.filter((p) => pending.has(p));
  // Prefer left-to-right flow. Break cycles for ranking only, keeping every edge.
  const limit = Math.max(2, Math.ceil(Math.sqrt(connected.length * 1.35)));
  while (pending.size) {
    const a = [...pending].sort(
      (a, b) =>
        incoming.get(a).size - incoming.get(b).size || adj.get(b).size - adj.get(a).size || a.order - b.order,
    )[0];
    pending.delete(a);
    for (const b of adj.get(a))
      if (pending.has(b)) {
        incoming.get(b).delete(a);
        b.col = Math.min(limit - 1, Math.max(b.col, a.col + 1));
      }
  }
  const blocks = [];
  if (connected.length) {
    const box = layout.pack(connected, (p) => p.col, 130, 46);
    blocks.push({ items: connected, ...box });
  }
  if (loose.length) {
    const cols = Math.min(
      loose.length,
      Math.max(connected.length ? 3 : 1, Math.ceil(Math.sqrt(loose.length * 0.88))),
    );
    for (let i = 0; i < loose.length; i += cols) {
      const items = loose.slice(i, i + cols);
      blocks.push({ items, ...layout.pack(items, (p) => p.order, 42, 32) });
    }
  }
  const h = blocks.reduce((v, b) => v + b.h + 36, -36),
    w = Math.max(0, ...blocks.map((b) => b.w));
  let y = -h / 2;
  for (const b of blocks) {
    for (const p of b.items) p.y += y + b.h / 2;
    y += b.h + 36;
  }
  return { groups: cards, w, h, frames: [] };
}
function ports(items, links) {
  // Keep symbol pins centered on their rows. Distribute file-level pins
  // according to the opposite endpoints, including reciprocal edges.
  for (const p of items) {
    const left = [],
      right = [];
    for (const e of links) {
      if (e.a !== p && e.b !== p) continue;
      const key = e.a === p ? 'ay' : 'by',
        other = e.a === p ? e.b : e.a;
      if (e[key] + p.h / 2 !== 30) continue;
      const end = other.y + (e.a === p ? e.by : e.ay);
      (other.x < p.x ? left : right).push({ e, key, end });
    }
    for (const side of [left, right]) {
      side.sort((a, b) => a.end - b.end);
      const pitch = Math.min(14, 42 / Math.max(1, side.length - 1));
      side.forEach(({ e, key }, i) => {
        e[key] += (i - (side.length - 1) / 2) * pitch;
      });
    }
  }
  for (const link of links) link.trunk = link.a.order + '-' + link.ay;
}
function dependencies(idx, ids = idx.files, opened = new Set(), flow = false) {
  const nodes = idx.model.nodes,
    groups = partition(idx, ids, ids.length > 24 ? 12 : 24);
  const mapped = new Map(),
    items = [],
    links = [],
    pairs = new Map();
  const compact =
    groups.length > 12 ||
    groups.some((g) => g.files.length > 1) ||
    ids.reduce((total, id) => total + idx.members.get(id).length, 0) > 150;
  for (const g of groups) {
    const n = nodes.get(g.id),
      group = g.files.length > 1;
    const all = group ? [] : idx.members.get(n.id);
    const shown = group ? [] : all.slice(0, opened.has(n.id) ? all.length : compact ? 0 : 12);
    const more = all.length > shown.length;
    const title = g.range ? n.name + ' \u00b7 ' + g.range.join('\u2013') : n.name;
    const p = {
      ...g,
      order: items.length,
      group,
      title,
      all,
      shown,
      more,
      w: Math.min(360, Math.max(compact ? 220 : 252, 94 + title.length * 7.4)),
      h: group ? 100 : 68 + shown.length * 28 + (more ? 28 : 0),
      offsets: new Map(shown.map((id, i) => [id, 75 + i * 28])),
      internal: 0,
    };
    items.push(p);
    for (const f of g.files) mapped.set(f, p);
  }
  let total = 0;
  for (const e of idx.relations) {
    if (flow && !['call', 'trigger', 'emit', 'listen', 'route', 'callback', 'instantiate'].includes(e.k))
      continue;
    const a = mapped.get(idx.owner.get(e.a)),
      b = mapped.get(idx.owner.get(e.b));
    if (!a || !b) continue;
    if (a === b) {
      a.internal++;
      continue;
    }
    total++;
    const ay = flow ? (a.offsets.get(e.a) ?? 30) : 30,
      by = flow ? (b.offsets.get(e.b) ?? 30) : 30;
    const key = [a.order, b.order, ay, by].join('/');
    let edge = pairs.get(key);
    if (!edge) {
      edge = {
        a,
        b,
        k: e.k,
        possible: !!e.possible,
        ay: ay - a.h / 2,
        by: by - b.h / 2,
        count: 0,
        kinds: new Set(),
        ends: new Set(),
      };
      pairs.set(key, edge);
      links.push(edge);
    }
    edge.kinds.add(e.k);
    edge.count++;
    edge.possible ||= !!e.possible;
    edge.ends.add(e.a);
    edge.ends.add(e.b);
  }
  const area = position(items, links);
  ports(items, links);
  return { items, area, links, total, files: ids.length, grouped: items.some((p) => p.group) };
}
function hierarchy(idx, start = idx.root, measure = (s) => s.length * 8, subset = null, limit = 110) {
  const nodes = idx.model.nodes,
    items = [],
    links = [];
  function add(id, parent) {
    const n = nodes.get(id),
      title = n.name;
    const p = {
      id,
      parent,
      title,
      level: parent ? parent.level + 1 : 0,
      children: [],
      w: Math.min(290, Math.max(97, measure(title) + 54)),
      h: 34,
      order: items.length,
    };
    if (parent) {
      parent.children.push(p);
      links.push({ a: parent, b: p, k: 'contains' });
    }
    items.push(p);
  }
  add(start, null);
  for (let i = 0; i < items.length; i++) {
    const p = items[i],
      kids = !i && subset ? subset : idx.children.get(p.id);
    if (p.subset) continue;
    if (!i && kids.length >= limit) {
      const step = Math.ceil(kids.length / Math.min(20, Math.floor(limit / 2)));
      for (let j = 0; j < kids.length; j += step) {
        const chunk = kids.slice(j, j + step);
        add(p.id, p);
        const group = items.at(-1);
        group.subset = chunk;
        group.title = nodes.get(chunk[0]).name + ' \u2026 ' + nodes.get(chunk.at(-1)).name;
        group.folded = chunk.reduce((v, id) => v + idx.size.get(id), 0);
        group.w = Math.min(345, measure(group.title) + 108);
      }
      continue;
    }
    if (i && items.length + kids.length > limit) {
      p.folded = idx.size.get(p.id) - 1;
      p.w += 49;
      continue;
    }
    for (const id of kids) add(id, p);
  }
  for (let j = items.length - 1; j >= 0; j--) {
    const p = items[j];
    p.subtree = p.children.reduce((s, c) => s + c.subtree, 0) || 48;
  }
  const area = layout.pack(items, (p) => p.level, 58, 14);
  area.h = items[0].subtree;
  area.groups = items;
  area.frames = [];
  items[0].y = 0;
  for (const p of items) {
    let y = p.y - p.subtree / 2;
    for (const child of p.children) {
      child.y = y + child.subtree / 2;
      y += child.subtree;
    }
  }
  const total = subset ? 1 + subset.reduce((v, id) => v + idx.size.get(id), 0) : idx.size.get(start);
  return { area, items, links, total };
}
export { index, dependencies, hierarchy };
