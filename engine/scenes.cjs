'use strict';
const messages = require('./en.json');
const { parseTree, findNodeAtLocation, getNodeValue, printParseErrorCode } = require('jsonc-parser');

function indexScenes(c, { classes, members, handlers }) {
  const { add, edge, byId, problem } = c;
  for (const file of c.tables) {
    const raw = c.sources[file],
      errors = [];
    const tree = parseTree(raw, errors, { disallowComments: true });
    if (errors.length || tree?.type !== 'array')
      throw new Error(
        file +
          ' - ' +
          (errors.length ? printParseErrorCode(errors[0].error) : messages.unsupportedSerialization),
      );
    const data = getNodeValue(tree),
      ids = new Map(),
      hosts = new Map();
    const starts = [0];
    for (let i = 0; i < raw.length; i++) if (raw[i] === '\n') starts.push(i + 1);
    function line(x) {
      let a = 0,
        b = starts.length;
      while (a + 1 < b) {
        const mid = (a + b) >> 1;
        if (starts[mid] <= x) a = mid;
        else b = mid;
      }
      return a + 1;
    }
    function site(i, ...keys) {
      const node = findNodeAtLocation(tree, [i, ...keys]) || tree.children[i];
      if (!node) return { file, line: 1 };
      const key = node.parent?.type === 'property' ? node.parent.children[0] : node;
      const at = line(key.offset);
      return {
        file,
        line: at,
        at,
        end: line(node.offset + node.length - 1),
        col: key.offset - starts[at - 1],
        len: Math.min(key.length, 80),
      };
    }
    const root = (data[0]?.scene || data[0]?.data)?.__id__;
    if (!Number.isInteger(root) || !data[root]) throw new Error(file + (' ' + messages.rootNotFound));
    const nodeType = (o) => o?.__type__ === 'cc.Node' || o?.__type__ === 'cc.Scene';
    for (const [i, o] of data.entries()) {
      if (!o || (!nodeType(o) && !o.node)) continue;
      const type = o.__type__ || 'unknown';
      const script = c.scripts.get(type),
        cls = classes.get(script) || [];
      const main =
        cls.length === 1
          ? cls[0]
          : cls.find((x) => byId.get(x).name === script?.split('/').pop().split('.')[0]);
      const kind = nodeType(o) ? (type === 'cc.Scene' ? 'sceneRoot' : 'node') : 'component';
      const name = nodeType(o) ? o._name || messages.unnamed : byId.get(main)?.name || type;
      const id = file + '@' + i;
      const pos = site(i);
      const anchor = site(i, nodeType(o) ? '_name' : '__type__');
      ids.set(
        i,
        add(id, kind, name, {
          ...pos,
          at: anchor.at,
          col: anchor.col,
          len: anchor.len,
          scope: byId.get(file).name,
          serial: i,
        }),
      );
      if (kind !== 'component') continue;
      if (main) {
        hosts.set(i, main);
        edge(id, main, 'script', site(i, '__type__'));
      } else if (script) edge(id, script, 'script', site(i, '__type__'));
      else if (!/^(cc|sp|dragonBones)\./.test(type))
        problem(file, pos.line, messages.missingComponentScript + ' ' + type);
    }
    if (!ids.has(root)) throw new Error(file + (' ' + messages.invalidSceneRoot));
    for (const [i, id] of ids) {
      const o = data[i],
        isNode = nodeType(o),
        n = byId.get(id);
      const parent = isNode ? o._parent?.__id__ : o.node?.__id__;
      n.owner = i === root ? file : ids.get(parent);
      if (!n.owner) {
        problem(file, n.line, messages.missingParent + i);
        n.owner = file;
      }
      if (i !== root && n.owner !== file) {
        const list = data[parent]?.[isNode ? '_children' : '_components'];
        if (!list?.some((x) => x?.__id__ === i)) problem(file, n.line, messages.inconsistentParent + i);
      }
      const seen = new Set(),
        parts = [];
      for (let p = i; ids.has(p); p = nodeType(data[p]) ? data[p]._parent?.__id__ : data[p].node?.__id__) {
        if (seen.has(p)) throw new Error(file + (' ' + messages.parentCycle) + p);
        seen.add(p);
        parts.unshift(byId.get(ids.get(p)).name);
      }
      n.path = parts.join('/');
      if (!isNode) n.scope = data[parent]?._name || n.scope;
    }
    const handleRef = (i, key, ref, path) => {
      if (!ref || typeof ref !== 'object') return;
      if (Array.isArray(ref)) {
        ref.forEach((r, j) => handleRef(i, key, r, [...path, j]));
        return;
      }
      const host = hosts.get(i);
      const local = ref.__id__,
        uuid = ref.__uuid__;
      const target = uuid ? c.uuids.get(uuid) : ids.get(local);
      if (!target || !byId.has(target)) {
        if (uuid || (local !== undefined && !data[local]))
          problem(
            file,
            site(i, ...path).line,
            messages.unresolvedReference + ' ' + key + ' -> ' + (uuid ?? local),
            'info',
          );
        return;
      }
      const loc = site(i, ...path);
      edge(ids.get(i), target, 'bind', loc, key);
      if (!host) return;
      const field = members.get(host + '|' + key);
      if (!field) return;
      edge(field, target, 'bind', loc, key);
      for (const h of handlers)
        if (h.field === field) {
          if (byId.get(target)?.kind !== 'component' && byId.get(target)?.kind !== 'node') continue;
          edge(target, h.event, 'trigger', h.site, key + (h.loop ? '[]' : ''), true);
        }
    };
    for (const [i, id] of ids) {
      const obj = data[i];
      if (nodeType(obj)) {
        const info = data[obj._prefab?.__id__],
          uuid = info?.asset?.__uuid__;
        if (uuid && c.uuids.has(uuid) && c.uuids.get(uuid) !== file && byId.has(c.uuids.get(uuid)))
          edge(id, c.uuids.get(uuid), 'instance', site(obj._prefab.__id__, 'asset'));
        continue;
      }
      for (const [k, v] of Object.entries(obj)) {
        if (['node', '__prefab', '__editorExtras__', 'clickEvents'].includes(k)) continue;
        handleRef(i, k, v, [k]);
      }
      if (Array.isArray(obj.clickEvents))
        for (const [j, ref] of obj.clickEvents.entries()) {
          const ev = data[ref.__id__] || ref;
          const loc = site(i, 'clickEvents', j);
          const candidates = (data[ev.target?.__id__]?._components || [])
            .map((x) => hosts.get(x.__id__))
            .filter(Boolean)
            .filter(
              (x) =>
                [byId.get(x).name, byId.get(x).ccname].includes(ev.component) ||
                (ev._componentId && c.scripts.get(ev._componentId) === byId.get(x).file),
            )
            .map((x) => members.get(x + '|' + ev.handler))
            .filter(Boolean);
          if (candidates.length === 1) edge(id, candidates[0], 'listen', loc, 'clickEvents', true);
          else problem(file, loc.line, messages.unresolvedClick + ' ' + (ev.handler || '?'));
        }
    }
  }
}
module.exports = { indexScenes };
