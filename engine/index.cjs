'use strict';
const messages = require('./en.json');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { indexScripts } = require('./scripts.cjs');
const { indexScenes } = require('./scenes.cjs');
const { language, tsFamily } = require('./languages.cjs');

function analyze(input, progress) {
  const creator = input.kind === 'creator';
  const root = input.path;
  const absolute = (f) => path.join(root, f);
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const sources = Object.create(null);
  const nodes = [],
    edges = [],
    issues = [],
    refs = [];
  const byId = new Map(),
    keys = new Set(),
    digests = new Map();
  const uuids = new Map(),
    scripts = new Map(),
    bundles = new Map();
  const stats = { scene: 0, prefab: 0, script: 0, node: 0, component: 0, event: 0, unresolved: 0 };
  const problem = (file, line, message, level = 'warning') => issues.push({ file, line, message, level });
  const add = (id, kind, name, data = {}) => {
    if (byId.has(id)) throw new Error(messages.duplicateIndex + ' ' + id);
    const n = { id, kind, name, ...data };
    nodes.push(n);
    byId.set(id, n);
    if (Object.hasOwn(stats, kind)) stats[kind]++;
    return id;
  };
  function edge(a, b, k, site, note = '', possible = false) {
    if (!byId.has(a) || !byId.has(b)) throw new Error(messages.invalidEndpoint + ' ' + a + ' -> ' + b);
    const key = JSON.stringify([a, b, k, site?.file, site?.line, site?.col, note]);
    if (keys.has(key)) return;
    keys.add(key);
    edges.push({ a, b, k, site, note, possible });
  }
  let bytes = 0;
  function read(f, save = true) {
    if (Object.hasOwn(sources, f)) return sources[f];
    const raw = fs.readFileSync(absolute(f));
    if ((bytes += raw.length) > 192 * 1024 * 1024) throw new Error(messages.inputTooLarge);
    digests.set(f, createHash('sha256').update(raw).digest('hex'));
    const value = raw.toString('utf8').replace(/^\uFEFF/, '');
    if (save) sources[f] = value;
    return value;
  }
  function json(f, save = false) {
    try {
      return JSON.parse(read(f, save));
    } catch (e) {
      throw new Error(f + ' - ' + e.message);
    }
  }
  progress(messages.checkingAssets);
  const files = input.entries
    .filter((e) => !e.dir && !e.skip && ((creator && e.path.startsWith('assets/')) || tsFamily(e.lang)))
    .map((e) => e.path)
    .sort();
  const pkg = creator ? json('package.json', true) : {};
  const version = pkg.creator?.version || pkg.creatorVersion;
  if (version && !/^3\./.test(version)) throw new Error(messages.creatorVersion + ' ' + version);
  if (creator && !version) problem('package.json', 1, messages.missingCreatorVersion);
  const code = [],
    tables = [];
  for (const f of files) {
    if (f.endsWith('.meta')) continue;
    const ext = path.extname(f).toLowerCase();
    const kind = tsFamily(language(f))
      ? 'script'
      : ext === '.scene'
        ? 'scene'
        : ext === '.prefab'
          ? 'prefab'
          : 'asset';
    const file = kind === 'asset' && !language(f) ? f + '.meta' : f;
    if (kind === 'script') code.push(f);
    if (kind === 'scene' || kind === 'prefab') tables.push(f);
    add(f, kind, path.basename(f), { file, line: 1, owner: 'project', scope: path.posix.dirname(f) });
    if (kind !== 'asset') read(f);
  }
  const register = (uuid, f) => {
    if (!uuid) return;
    if (uuids.has(uuid)) throw new Error(messages.duplicateUuid + ' ' + f + ' / ' + uuids.get(uuid));
    uuids.set(uuid, f);
  };
  for (const m of files.filter((f) => f.endsWith('.meta'))) {
    const f = m.slice(0, -5);
    const info = json(m, byId.get(f)?.kind === 'asset');
    register(info.uuid, f);
    for (const sub of Object.values(info.subMetas || {})) register(sub.uuid, f);
    if (info.userData?.isBundle) {
      const name = info.userData.bundleName || path.basename(f);
      if (bundles.has(name)) throw new Error(messages.duplicateBundle + ' ' + name);
      bundles.set(name, f);
    }
    if (byId.get(f)?.kind === 'script' && info.uuid) {
      scripts.set(info.uuid, f);
      const hex = info.uuid.replaceAll('-', '');
      if (/^[\da-f]{32}$/i.test(hex)) {
        const short =
          hex.slice(0, 5) +
          Buffer.from('000' + hex.slice(5), 'hex')
            .toString('base64')
            .slice(2);
        scripts.set(short, f);
      }
    }
  }
  const ctx = {
    root,
    absolute,
    rel,
    read,
    byId,
    add,
    edge,
    problem,
    stats,
    sources,
    refs,
    code,
    tables,
    uuids,
    scripts,
    bundles,
  };
  progress(messages.parsingScripts);
  const scriptInfo = indexScripts(ctx);
  if (creator) {
    progress(messages.checkingBindings);
    indexScenes(ctx, scriptInfo);
  }
  // workspace() rechecks the directory inventory and all file digests together.
  const digest = createHash('sha256');
  for (const [f, h] of digests) digest.update(f).update(h);
  return {
    version: version || (creator ? '3.x ?' : undefined),
    hash: digest.digest('hex'),
    checks: [...digests].map(([f, hash]) => [absolute(f), hash]),
    stats,
    nodes,
    edges,
    refs,
    issues,
    sources,
  };
}
module.exports = { analyze };
