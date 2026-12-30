import messages from './en.json' with { type: 'json' };
// Shared between the desktop renderer and graph regression tests.
import labels from '../engine/relations.json' with { type: 'json' };
const kinds = {
  workspace: messages.virtualRoot,
  folder: messages.folder,
  file: messages.file,
  go: messages.goFile,
  proto: messages.protocol,
  project: messages.project,
  scene: messages.scene,
  sceneRoot: messages.sceneRoot,
  prefab: messages.prefab,
  node: messages.node,
  component: messages.component,
  script: messages.script,
  class: messages.class,
  struct: messages.struct,
  type: messages.type,
  interface: messages.interface,
  enum: messages.enum,
  enumValue: messages.enumMember,
  signature: messages.signature,
  field: messages.field,
  method: messages.method,
  function: messages.function,
  callback: messages.callback,
  event: messages.event,
  asset: messages.asset,
};
const executable = new Set(['method', 'function', 'callback', 'event']);
const ordered = [
  'trigger',
  'emit',
  'listen',
  'route',
  'call',
  'callback',
  'instantiate',
  'instance',
  'load',
  'bind',
  'script',
  'contains',
  'extends',
  'import',
  'register',
  'access',
  'off',
  'typeRef',
];
const rank = new Map(ordered.map((k, i) => [k, i]));
const captions = {
  renameOffline: messages.renameOffline,
  _save: messages.saveNickname,
  _showProfile: messages.showProfile,
  _applyProfile: messages.receiveProfile,
  setProfile: messages.writeProfile,
  'Game.PlayerDataUpdated': messages.profileUpdated,
  _setEditing: messages.toggleEditing,
  populate: messages.fillDialog,
  logoutToLogin: messages.logout,
  setString: messages.writeString,
};
function alias(n) {
  if (n.kind === 'workspace') return messages.workspace;
  if (n.kind === 'event' && n.name.startsWith('CLICK - ')) return messages.clickEvent;
  if (n.kind === 'component') return n.scope;
  if (!n.file?.includes('/assets/scripts/')) return '';
  if (n.name === 'render' && n.scope === 'ProfilePanel') return messages.renderProfile;
  if (
    !/\/(?:ProfilePanel|MainMenuPanel|PlayerDataMgr|GameEvent|GlobalMgr|StorageManager|ServerSelectPanel|LoginView)\.ts$/.test(
      n.file || '',
    )
  )
    return '';
  return captions[n.name] || '';
}
function signature(n) {
  if (n.kind === 'event' && n.name.startsWith('CLICK - ')) return n.name.slice(8);
  return n.name + (executable.has(n.kind) && n.kind !== 'event' && !/^(get|set) /.test(n.name) ? '()' : '');
}
function push(map, k, v) {
  if (!map.has(k)) map.set(k, []);
  map.get(k).push(v);
}
class Model {
  constructor(snapshot) {
    this.data = snapshot;
    this.nodes = new Map(snapshot.nodes.map((n) => [n.id, n]));
    this.incoming = new Map();
    this.outgoing = new Map();
    this.children = new Map();
    this.references = new Map();
    for (const n of snapshot.nodes) if (n.owner) push(this.children, n.owner, n.id);
    for (const e of snapshot.edges) {
      push(this.incoming, e.b, e);
      push(this.outgoing, e.a, e);
    }
    for (const ref of snapshot.refs) push(this.references, ref.target, ref.site);
    this.searchRows = snapshot.nodes.map((n) => [
      n.id,
      [n.name, alias(n), n.scope, n.file, n.path, kinds[n.kind]].join(' ').toLowerCase(),
    ]);
  }
  search(text) {
    const parts = text.toLowerCase().trim().split(/\s+/);
    return this.searchRows
      .filter(([, s]) => parts.every((p) => s.includes(p)))
      .map(([id]) => id)
      .sort((a, b) => {
        const score = (id) => {
          const n = this.nodes.get(id);
          return [n.name, alias(n)].some((k) => k.toLowerCase() === parts[0])
            ? 0
            : n.name.toLowerCase().includes(parts[0])
              ? 1
              : 2;
        };
        return (
          score(a) - score(b) ||
          Number(this.nodes.get(a).kind === 'signature') - Number(this.nodes.get(b).kind === 'signature')
        );
      });
  }
  adjacent(id, dir, mode) {
    const list = (dir === 1 ? this.outgoing : this.incoming).get(id) || [];
    const grouped = new Map();
    for (const e of list) {
      const target = dir === 1 ? e.b : e.a;
      if (
        mode === 'structure' &&
        ![
          'contains',
          'bind',
          'extends',
          'script',
          'instance',
          'load',
          'import',
          'instantiate',
          'trigger',
        ].includes(e.k)
      )
        continue;
      if (mode === 'flow') {
        if (['import', 'extends', 'access', 'register', 'off', 'typeRef'].includes(e.k)) continue;
        if (
          e.k === 'contains' &&
          !['workspace', 'project', 'folder', 'scene', 'sceneRoot', 'node', 'prefab'].includes(
            this.nodes.get(e.a).kind,
          )
        )
          continue;
        if (
          e.k === 'bind' &&
          this.nodes.get(e.a).kind === 'component' &&
          !this.nodes.get(e.a).name.startsWith('cc.')
        )
          continue;
        if (e.k === 'bind' && this.nodes.get(e.b).kind === 'node' && this.nodes.get(e.a).owner === e.b)
          continue;
      }
      const key = JSON.stringify([target, e.k]);
      if (!grouped.has(key)) grouped.set(key, { id: target, k: e.k, possible: e.possible, count: 0 });
      const relation = grouped.get(key);
      relation.count++;
      relation.possible ||= !!e.possible;
    }
    return [...grouped.values()].sort((a, b) => rank.get(a.k) - rank.get(b.k));
  }
  // A back edge terminates only the current path. A diamond has two independent branches.
  // Both traversal and layout are iterative, even for extremely long calling chains.
  tree(id, { depth = 1, mode = 'flow', direction = 0, changes = new Map(), limit = 520 } = {}) {
    const root = { id, x: 0, y: 0, key: 'r', dir: 0, level: 0, children: [] };
    const items = [root],
      sides = [],
      queue = [];
    let omitted = 0;
    for (const dir of [-1, 1]) {
      if (direction && direction !== dir) continue;
      const side = { ...root, key: dir === 1 ? 'd' : 'u', dir, children: [] };
      sides.push(side);
      queue.push(side);
    }
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i];
      if (p.loop) continue;
      const choices = this.adjacent(p.id, p.dir, mode);
      p.total = choices.length;
      p.expanded = changes.get(p.key) ?? p.level < depth;
      if (!p.expanded) continue;
      for (let j = 0; j < choices.length; j++) {
        if (items.length >= limit) {
          omitted += choices.length - j;
          break;
        }
        const branch = choices[j];
        let ancestor = p;
        while (ancestor && ancestor.id !== branch.id) ancestor = ancestor.parent;
        const item = {
          ...branch,
          level: p.level + 1,
          dir: p.dir,
          key: p.key + '.' + j,
          parent: p,
          children: [],
          loop: !!ancestor,
          x: (p.level + 1) * p.dir * 268,
        };
        p.children.push(item);
        items.push(item);
        queue.push(item);
      }
    }
    for (let i = queue.length - 1; i >= 0; i--) {
      const p = queue[i];
      p.height = p.children.reduce((h, x) => h + x.height, 0) || 112;
    }
    for (const p of queue) {
      let top = p.y - p.height / 2;
      for (const child of p.children) {
        child.y = top + child.height / 2;
        top += child.height;
      }
    }
    return { items, sides, omitted };
  }
  evidence(id, expanded = []) {
    const rows = [],
      seen = new Set(),
      located = new Set(),
      keys = new Set([id, ...expanded]);
    const include = (s, kind, other, possible = false) => {
      if (!s?.file || !s.line) return;
      const k = JSON.stringify([s.file, s.at || s.line, s.col, other, kind]);
      if (seen.has(k)) return;
      seen.add(k);
      located.add(JSON.stringify([s.file, s.at || s.line, s.col]));
      rows.push({ site: s, kind, other, possible });
    };
    include(this.nodes.get(id), 'definition', id);
    for (const key of keys) {
      if (key !== id) include(this.nodes.get(key), 'related', key);
      for (const e of [...(this.incoming.get(key) || []), ...(this.outgoing.get(key) || [])]) {
        if (e.k === 'contains') continue;
        const other = e.a === key ? e.b : e.a;
        include(e.site, e.k, other, e.possible);
        const target = this.nodes.get(other);
        if (
          other !== id &&
          ['call', 'route', 'listen', 'callback', 'access', 'trigger', 'script', 'bind', 'typeRef'].includes(
            e.k,
          )
        )
          include(target, 'related', other, e.possible);
        if (target?.kind === 'event') {
          include(target, 'related', other);
          for (const handler of this.outgoing.get(other) || [])
            if (handler.k === 'listen' && handler.b !== key) include(handler.site, 'listen', handler.b, true);
        }
      }
      for (const s of this.references.get(key) || []) {
        if (!located.has(JSON.stringify([s.file, s.line, s.col]))) include(s, 'ref', key);
      }
    }
    return rows;
  }
}
export { Model, labels, kinds, alias, signature, executable };
