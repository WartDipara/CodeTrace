'use strict';
const messages = require('./en.json');
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { analyze } = require('./index.cjs');
const { scanLanguages, tsFamily } = require('./languages.cjs');
const { analyzeSyntax } = require('./syntax.cjs');
const skipNames = new Set([
  '.git',
  '.svn',
  'node_modules',
  '.cache',
  '.idea',
  '.vscode',
  'vendor',
  'dist',
  'build',
  '__pycache__',
  '.venv',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  '.gradle',
  '.vs',
  'obj',
  'target',
  'cmake-build-debug',
  'cmake-build-release',
]);
const digest = (s) => crypto.createHash('sha256').update(s).digest('hex');
const norm = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
function preview(folders) {
  const roots = [],
    names = new Set();
  const paths = folders.map((f) => fs.realpathSync(f));
  for (const folder of paths) {
    if (!fs.statSync(folder).isDirectory()) throw new Error(messages.chooseDirectory);
    const name = path.basename(folder);
    if (!name) throw new Error(messages.chooseProject);
    for (const r of roots) {
      const inside = (a, b) => norm(a) === norm(b) || norm(a).startsWith(norm(b) + path.sep);
      if (inside(folder, r.path) || inside(r.path, folder))
        throw new Error(messages.overlappingRoots + '\n' + folder);
    }
    const has = (rel) => fs.existsSync(path.join(folder, rel));
    const unity = has('ProjectSettings/ProjectVersion.txt') && has('Assets');
    let kind = has('go.mod') ? 'go' : 'folder';
    const mayBeCreator = !unity && has('assets') && has('package.json');
    if (mayBeCreator) {
      let creator = has('settings/v2/packages/project.json');
      try {
        const pkg = JSON.parse(
          fs.readFileSync(path.join(folder, 'package.json'), 'utf8').replace(/^\uFEFF/, ''),
        );
        creator ||= pkg?.creator?.version || pkg?.creatorVersion;
      } catch {
        /* Invalid manifests are reported when indexing a Creator project. */
      }
      if (creator) kind = 'creator';
    }
    const id = 'p:' + digest(norm(folder)).slice(0, 16);
    let title = name;
    if (names.has(norm(name))) title += ' - ' + id.slice(-5);
    names.add(norm(title));
    const entries = [];
    function walk(dir) {
      const children = fs
        .readdirSync(path.join(folder, dir), { withFileTypes: true })
        .sort(
          (a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'en'),
        );
      for (const x of children) {
        const file = dir ? dir + '/' + x.name : x.name;
        const skip =
          x.isSymbolicLink() ||
          (x.isDirectory() &&
            (skipNames.has(x.name) ||
              (unity && !dir && ['Library', 'Logs', 'Temp', 'UserSettings', 'Obj'].includes(x.name)) ||
              (kind === 'creator' &&
                !dir &&
                ['library', 'temp', 'local', 'profiles', '.creator'].includes(x.name))));
        entries.push({ path: file, dir: x.isDirectory(), skip: !!skip });
        if (entries.length > 80000) throw new Error(messages.entryLimit);
        if (x.isDirectory() && !skip) walk(file);
      }
    }
    walk('');
    if (mayBeCreator && entries.some((e) => /^assets\/.*\.(?:scene|prefab)$/.test(e.path))) kind = 'creator';
    roots.push({ id, path: folder, title, kind, entries, languages: scanLanguages(entries) });
  }
  return { rootId: roots.length === 1 ? roots[0].id : 'workspace', roots };
}
function goInfo(sources, issues) {
  const files = Object.fromEntries(Object.entries(sources).filter(([k]) => /\.go$/i.test(k)));
  if (!Object.keys(files).length) return;
  const packages = Object.create(null),
    modules = new Map(),
    locations = new Map();
  for (const f of Object.keys(files)) {
    const dir = path.posix.dirname(f);
    let root = dir;
    while (root !== '.' && !Object.hasOwn(sources, root + '/go.mod')) root = path.posix.dirname(root);
    const config = path.posix.join(root, 'go.mod');
    const mod = sources[config]?.match(/^module\s+["']?([^\s"']+)/m)?.[1] || 'local';
    if (!modules.has(mod)) modules.set(mod, new Set());
    modules.get(mod).add(config);
    locations.set(f, { mod, root, dir });
  }
  for (const [mod, configs] of modules)
    if (configs.size > 1)
      issues.push({
        file: [...configs][0],
        line: 1,
        level: 'warning',
        message: messages.duplicateGoModule + ' ' + mod,
      });
  for (const [f, { mod, root, dir }] of locations) {
    const prefix = modules.get(mod).size > 1 ? '#duplicate/' + root : mod;
    packages[f] = path.posix.join(prefix, root === '.' ? dir : dir.slice(root.length));
  }
  const exe = path.join(__dirname, process.platform === 'win32' ? 'goscan.exe' : 'goscan');
  if (!fs.existsSync(exe)) {
    issues.push({ file: 'go.mod', level: 'warning', line: 1, message: messages.missingGoHelper });
    return;
  }
  const p = spawnSync(exe, [], {
    input: JSON.stringify({ Packages: packages, Files: files }),
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    timeout: 90000,
    windowsHide: true,
  });
  if (p.status !== 0)
    throw new Error(messages.goFailure + ' ' + (p.error?.message || p.stderr.slice(0, 550)));
  const result = JSON.parse(p.stdout);
  for (const d of result.Diagnostics || [])
    issues.push({
      file: d.File,
      line: Number(d.Message.match(/:(\d+):\d+:/)?.[1]) || 1,
      level: 'warning',
      message: messages.goSyntaxError + ' ' + d.Message,
    });
  if (result.Unresolved)
    issues.push({
      file: sources['go.mod'] ? 'go.mod' : Object.keys(files)[0],
      line: 1,
      level: 'info',
      message: messages.goUnresolvedPrefix + ' (' + result.Unresolved + '). ' + messages.goUnresolvedSuffix,
    });
  return result;
}
async function workspace(folders, progress = () => {}) {
  if (!folders.length) throw new Error(messages.noRoots);
  const view = preview(folders);
  const nodes = [],
    edges = [],
    refs = [],
    issues = [],
    sources = Object.create(null);
  const stats = {
    scene: 0,
    prefab: 0,
    script: 0,
    node: 0,
    component: 0,
    event: 0,
    unresolved: 0,
    go: 0,
    folder: 0,
    languages: {},
  };
  const virtual = view.roots.length > 1;
  const hashes = [],
    checks = [];
  if (virtual)
    nodes.push({
      id: 'workspace',
      name: messages.workspace,
      kind: 'workspace',
      scope: messages.virtualRoot,
      line: 1,
    });
  for (const r of view.roots) {
    const id = (k) => r.id + '/' + k;
    const file = (f) => (f ? r.title + '/' + f : undefined);
    const site = (s) => s && { ...s, file: file(s.file) };
    const parent = (f) => (f.includes('/') ? id(path.posix.dirname(f)) : r.id);
    const attach = (n) => {
      if (n.owner) edges.push({ a: n.owner, b: n.id, k: 'contains' });
      nodes.push(n);
    };
    progress(r.title + (' ' + messages.indexingTree));
    const langs = new Map(r.entries.filter((e) => e.lang).map((e) => [e.path, e.lang]));
    for (const [k, count] of Object.entries(r.languages))
      stats.languages[k] = (stats.languages[k] || 0) + count;
    const info =
      r.kind === 'creator' || Object.keys(r.languages).some(tsFamily)
        ? analyze(r, (m) => progress(r.title + ' - ' + m))
        : { nodes: [], edges: [], refs: [], issues: [], sources: {}, stats: {} };
    const existing = new Set(info.nodes.map((n) => n.id));
    if (info.checks) {
      hashes.push(info.hash);
      for (const check of info.checks) checks.push(check);
    }
    let size = 0;
    for (const e of r.entries) {
      if (
        e.skip ||
        e.dir ||
        Object.hasOwn(info.sources, e.path) ||
        (!e.lang && !/\.(?:mod|proto|rs|md)$/i.test(e.path))
      )
        continue;
      const absolute = path.join(r.path, e.path);
      const bytes = fs.readFileSync(absolute);
      if ((size += bytes.length) > 128 * 1024 * 1024) throw new Error(messages.textLimit);
      info.sources[e.path] = bytes.toString('utf8').replace(/^\uFEFF/, '');
      const hash = digest(bytes);
      hashes.push(e.path, hash);
      checks.push([absolute, hash]);
    }
    await analyzeSyntax(info, langs, (msg) => progress(r.title + ' - ' + msg));
    const rootFile = r.kind === 'creator' ? 'package.json' : r.kind === 'go' ? 'go.mod' : 'README.md';
    attach({
      id: r.id,
      name: r.title,
      kind: 'project',
      file: file(rootFile),
      scope:
        r.kind === 'creator'
          ? 'Cocos Creator ' + info.version
          : r.kind === 'go'
            ? messages.goModule
            : messages.folder,
      owner: virtual ? 'workspace' : undefined,
      line: 1,
    });
    for (const e of r.entries) {
      if (existing.has(e.path)) continue;
      const isGo = e.lang === 'go';
      const kind = e.dir
        ? 'folder'
        : isGo
          ? 'go'
          : e.lang
            ? 'script'
            : e.path.endsWith('.proto')
              ? 'proto'
              : 'file';
      if (isGo) stats.go++;
      else if (e.lang) stats.script++;
      if (e.dir) stats.folder++;
      attach({
        id: id(e.path),
        kind,
        name: path.posix.basename(e.path),
        scope: path.posix.dirname(file(e.path)),
        line: 1,
        file: file(e.path),
        owner: parent(e.path),
        skip: e.skip,
        lang: e.lang,
      });
    }
    for (const n of info.nodes) {
      const owner = n.owner === 'project' ? parent(n.id) : n.owner ? id(n.owner) : id(n.file);
      const lang = langs.get(n.file);
      if (lang && n.kind === 'asset') {
        n.kind = lang === 'go' ? 'go' : 'script';
        if (lang === 'go') stats.go++;
        else stats.script++;
      }
      attach({ ...n, id: id(n.id), file: file(n.file), owner, lang });
    }
    for (const e of info.edges) edges.push({ ...e, a: id(e.a), b: id(e.b), site: site(e.site) });
    for (const ref of info.refs) refs.push({ ...ref, target: id(ref.target), site: site(ref.site) });
    for (const [k, v] of Object.entries(info.stats)) stats[k] += v;
    if (r.languages.go) {
      progress(r.title + (' ' + messages.indexingGo));
      const result = goInfo(info.sources, info.issues);
      stats.unresolved += result?.Unresolved || 0;
      const pos = (p) => ({ file: file(p.File), line: p.Line, end: p.End, at: p.At, col: p.Col, len: p.Len });
      for (const n of result?.Nodes || [])
        attach({
          ...pos(n),
          id: id(n.ID),
          owner: id(n.File),
          kind: n.Kind,
          scope: n.Scope,
          name: n.Name,
          lang: 'go',
        });
      for (const imp of result?.Imports || [])
        edges.push({
          a: id(imp.Site.File),
          b: imp.Dir === '.' ? r.id : id(imp.Dir),
          k: 'import',
          site: pos(imp.Site),
        });
      for (const e of result?.Edges || [])
        edges.push({ a: id(e.From), b: id(e.To), k: 'call', site: pos(e.Site), possible: e.Possible });
      for (const e of result?.Refs || []) refs.push({ site: pos(e.Site), target: id(e.To) });
    }
    for (const i of info.issues) issues.push(site(i));
    for (const [f, text] of Object.entries(info.sources)) sources[file(f)] = text;
    r.version = info.version;
  }
  progress(messages.checkingFiles);
  const now = preview(folders);
  for (const [i, r] of view.roots.entries())
    if (
      r.path !== now.roots[i].path ||
      r.kind !== now.roots[i].kind ||
      JSON.stringify(r.entries) !== JSON.stringify(now.roots[i].entries)
    )
      throw new Error(r.title + (' ' + messages.inventoryChanged));
  for (const [f, h] of checks)
    if (digest(fs.readFileSync(f)) !== h) throw new Error(messages.sourceChanged + ' ' + f);
  const ids = new Set(nodes.map((n) => n.id));
  if (ids.size !== nodes.length) throw new Error(messages.duplicateNode);
  for (const e of edges)
    if (!ids.has(e.a) || !ids.has(e.b)) throw new Error(messages.missingEndpoint + ' ' + e.a + ' -> ' + e.b);
  for (const ref of refs)
    if (!ids.has(ref.target)) throw new Error(messages.missingEndpoint + ' ' + ref.target);
  if (
    !ids.has(view.rootId) ||
    nodes.some((n) => n.id !== view.rootId && (!ids.has(n.owner) || n.owner === n.id))
  )
    throw new Error(messages.orphanNode);
  const roots = view.roots.map(({ entries, ...r }) => r);
  return {
    schema: 2,
    root: JSON.stringify(roots.map((x) => x.path)),
    roots,
    rootId: view.rootId,
    stats,
    issues,
    nodes,
    edges,
    refs,
    sources,
    hash: digest(JSON.stringify([now, hashes])),
  };
}
module.exports = { workspace, preview };
