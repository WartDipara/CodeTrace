'use strict';
const messages = require('./en.json');
// Syntax-based matches are candidates. No name-only linking across languages or workspaces.
const path = require('node:path').posix;
const { names } = require('./languages.cjs');
const join = (...parts) => parts.filter(Boolean).join('.');
const typeKinds = new Set(['interface', 'class', 'struct', 'enum', 'type']);
const callable = new Set(['method', 'function', 'class', 'struct', 'signature']);
const native = (d) => ['cpp', 'c'].includes(d.lang);
const family = (d) => (native(d) ? 'native' : d.lang);
function push(map, k, item) {
  if (!map.has(k)) map.set(k, []);
  map.get(k).push(item);
}
// Resolve imports from indexed paths and qualified types, without scanning all
// source files for each include / using / import.
function modules(docs) {
  const paths = new Map(),
    suffixes = new Map(),
    types = new Map();
  for (const d of docs) {
    const key = family(d) + '|';
    paths.set(key + d.file, d);
    push(suffixes, key + path.basename(d.file), d);
    if (d.lang === 'java' || d.lang === 'csharp') {
      for (const def of d.defs) if (typeKinds.has(def.kind)) push(types, key + def.full, d);
    }
  }
  return { paths, suffixes, types };
}
function moduleCandidates(doc, imp, { paths, suffixes, types }) {
  const key = family(doc) + '|';
  const lookup = (names) => names.map((name) => paths.get(key + name)).filter((x) => x && x !== doc);
  const suffixMatch = (name) =>
    (suffixes.get(key + path.basename(name)) || []).filter(
      (x) => x !== doc && (x.file === name || x.file.endsWith('/' + name)),
    );
  const mod = imp.module;
  if (native(doc)) {
    const exact = path.normalize(path.join(path.dirname(doc.file), mod));
    const local = lookup([exact]);
    return local.length ? local : suffixMatch(mod);
  }
  if (doc.lang === 'java' || doc.lang === 'csharp') {
    // A package import doesn't imply a dependency on every file in that package.
    for (let q = mod; q; q = q.split('.').slice(0, -1).join('.')) {
      const found = types.get(key + q);
      if (found) return [...new Set(found.filter((d) => d !== doc))];
    }
    return [];
  }
  const up = mod.match(/^\.+/)?.[0].length || 0;
  const relative = mod.slice(up).replaceAll('.', '/');
  const suffix = doc.lang === 'lua' ? '.lua' : '.py';
  const dir = path.dirname(doc.file);
  const name = up ? path.normalize(path.join(dir, '../'.repeat(up - 1), relative)) : relative;
  const matches = (s) => {
    const possible = [s + suffix, s + (doc.lang === 'lua' ? '/init.lua' : '/__init__.py')];
    const exact = lookup(possible);
    if (exact.length || up) return exact;
    const near = lookup(possible.map((p) => path.join(dir, p)));
    return near.length ? near : possible.flatMap(suffixMatch);
  };
  if (imp.symbol && imp.symbol !== '*') {
    const nested = matches(path.normalize(path.join(name, imp.symbol)));
    if (nested.length) {
      imp.asModule = true;
      return nested;
    }
  }
  return matches(name);
}

function link(docs, info) {
  const sources = modules(docs),
    index = new Map(),
    files = new Map(),
    edges = new Set();
  const problem = (site, message) =>
    info.issues.push({ file: site.file, line: site.line, level: 'info', message });
  function emit(a, b, k, site, note, possible = true) {
    const key = JSON.stringify([a, b, k, site.line, site.col]);
    if (edges.has(key)) return;
    edges.add(key);
    info.edges.push({ a, b, k, site, note, possible });
    if (k !== 'import') info.refs.push({ target: b, site });
  }
  for (const doc of docs) {
    files.set(doc.file, doc);
    for (const d of doc.defs) push(index, family(doc) + '|' + d.name, d);
  }
  for (const doc of docs) {
    for (const imp of doc.imports) {
      const candidates = moduleCandidates(doc, imp, sources);
      imp.matches = candidates;
      if (candidates.length > 1 && !['java', 'csharp'].includes(doc.lang)) {
        problem(imp.site, messages.ambiguousModule + ' ' + imp.module);
        imp.matches = [];
      }
      for (const dest of imp.matches) {
        if (doc.lang === 'csharp' && imp.wild) continue;
        emit(doc.file, dest.file, 'import', imp.site, imp.module);
      }
    }
  }
  for (const doc of docs) {
    let misses = 0,
      firstMissing;
    for (const base of doc.bases) resolve(base, true);
    for (const call of doc.calls) resolve(call, false);
    if (misses)
      problem(firstMissing, names[doc.lang] + ' - ' + messages.unresolvedTargets + ' (' + misses + ')');
    info.stats.unresolved = (info.stats.unresolved || 0) + misses;
    function resolve(rec, isBase) {
      const { scope, expr, site } = rec;
      const word = expr.split('.');
      let name = word.pop(),
        recv = word.join('.');
      let targetModule = null,
        viaImport;
      const dynamic = ['lua', 'python'].includes(doc.lang);
      if (['this', 'self', 'cls'].includes(recv)) recv = scope.member;
      else if (recv) {
        for (let p = scope; p; p = p.parent) {
          if (p.variables.has(recv)) {
            recv = p.variables.get(recv);
            break;
          }
        }
      }
      if (dynamic) {
        const alias = recv || name;
        for (let p = scope; p; p = p.parent) {
          if (p.params?.has(alias)) return missing();
          const matching = doc.imports.filter(
            (i) => i.scope === p && i.alias && (i.alias === alias || recv.startsWith(i.alias + '.')),
          );
          if (matching.length > 1) return missing();
          if (matching.length) {
            viaImport = matching[0];
            break;
          }
        }
        if (viaImport && viaImport.matches.length === 1) {
          targetModule = viaImport.matches[0];
          const suffix = recv.slice(viaImport.alias.length).replace(/^\./, '');
          if (viaImport.symbol && !viaImport.asModule) {
            if (!recv) name = viaImport.symbol;
            else recv = join(viaImport.symbol, suffix);
          } else recv = suffix;
        }
        if (viaImport && !targetModule) return missing();
      }
      const all = index.get(family(doc) + '|' + name) || [];
      const wanted = all.filter((d) =>
        isBase
          ? typeKinds.has(d.kind) && d !== scope
          : callable.has(d.kind) && (d.arity == null || rec.arity == null || d.arity === rec.arity),
      );
      const scopes = [];
      for (let p = scope; p; p = p.parent) scopes.push(p.prefix);
      const rank = (d) => {
        const same = d.file === doc.file;
        if (d.internal && !same) return 0;
        if (
          ['class', 'struct'].includes(d.kind) &&
          !isBase &&
          !rec.ctor &&
          !['cpp', 'python', 'lua'].includes(doc.lang)
        )
          return 0;
        if (dynamic) {
          if (targetModule) {
            if (d.file !== targetModule.file) return 0;
            if (doc.lang === 'lua') {
              if (recv) return d.container === recv ? 14 : 0;
              return d.container === targetModule.exported ||
                (!d.container && targetModule.exported === d.name) ||
                (!d.container && targetModule.exported?.startsWith('{'))
                ? 14
                : 0;
            }
            return recv === d.container ? 14 : 0;
          }
          if (!same) return 0;
          if (recv) return d.container === recv ? 13 : 0;
          if (doc.lang === 'python' && d.kind === 'method' && !isBase) return 0;
          const i = scopes.indexOf(d.container);
          return i >= 0 ? Math.max(1, 12 - i) : 0;
        }
        if (doc.lang === 'csharp' || doc.lang === 'java') {
          const current = scope.member || scope.prefix;
          const namespace = scope.member ? scope.member.split('.').slice(0, -1).join('.') : doc.package;
          const target = isBase || rec.ctor ? d.full : d.container;
          const q = isBase || rec.ctor ? join(recv, name) : recv;
          if (rec.ctor && d.kind !== 'class' && d.container !== join(namespace, q) && d.container !== q)
            return 0;
          if (!q)
            return d.container === current
              ? 14
              : doc.imports.some((i) => i.module === d.full || (i.staticImport && i.module === d.container))
                ? 9
                : 0;
          if (target === q || (rec.ctor && d.container === q)) return 15;
          if (target === join(namespace, q) || (rec.ctor && d.container === join(namespace, q))) return 14;
          if (doc.imports.some((i) => (i.alias === q && i.module === target) || join(i.module, q) === target))
            return 13;
          return 0;
        }
        if (native(doc)) {
          const containers = new Set(
            recv
              ? [recv, join(scope.member, recv), join(scope.container, recv)]
              : [...scopes, scope.member, scope.container, ''],
          );
          if (!containers.has(d.container)) return 0;
          if (same) return d.container === scope.member || d.container === scope.container ? 15 : 14;
          if (doc.imports.some((i) => i.matches.some((m) => m.file === d.file))) return 11;
          const signature = wanted.some(
            (s) =>
              s.kind === 'signature' &&
              s.full === d.full &&
              (s.file === doc.file || doc.imports.some((i) => i.matches.some((m) => m.file === s.file))),
          );
          if (signature) return 10;
          if (
            !d.internal &&
            doc.lang === files.get(d.file).lang &&
            path.dirname(d.file) === path.dirname(doc.file)
          )
            return 5;
        }
        return 0;
      };
      let ranked = wanted.map((d) => ({ d, score: rank(d) })).filter((x) => x.score > 0);
      if (ranked.some((x) => ['function', 'method'].includes(x.d.kind)))
        ranked = ranked.filter((x) => !['signature', 'class', 'struct'].includes(x.d.kind));
      if (!ranked.length) return missing();
      const best = Math.max(...ranked.map((x) => x.score));
      const top = ranked.filter((x) => x.score === best);
      if (top.length > 1) {
        problem(site, messages.ambiguousTarget + ' ' + expr);
        return missing();
      }
      const d = top[0].d;
      emit(
        scope.id,
        d.id,
        rec.typeUse ? 'typeRef' : isBase ? 'extends' : 'call',
        site,
        messages.staticCandidate + ' ' + expr,
      );
      function missing() {
        if (!isBase) {
          misses++;
          firstMissing ??= site;
        }
      }
    }
  }
}
module.exports = { link };
