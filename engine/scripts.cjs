'use strict';
const messages = require('./en.json');
const ts = require('typescript');
const path = require('node:path');
const fs = require('node:fs');

function indexScripts(c) {
  const { absolute, rel, byId, add, edge, problem, read, sources } = c;
  const classes = new Map(),
    members = new Map(),
    handlers = [],
    routes = [];
  const symbols = new Map(),
    defs = new Map(),
    buses = new Map(),
    callbacks = new Map();
  const configName = fs.existsSync(absolute('tsconfig.json')) ? 'tsconfig.json' : 'jsconfig.json';
  const config = absolute(configName).split(path.sep).join('/');
  let excluded = () => false;
  const options = {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    experimentalDecorators: true,
  };
  const fileText = (f) => {
    const local = rel(f);
    if (Object.hasOwn(sources, local)) return sources[local];
    if (
      !local.startsWith('../') &&
      !path.isAbsolute(local) &&
      !local.startsWith('node_modules/') &&
      fs.existsSync(f) &&
      fs.statSync(f).isFile()
    )
      return read(local, false);
    return ts.sys.readFile(f);
  };
  const message = (d) => ts.flattenDiagnosticMessageText(d.messageText, ' ');
  if (fs.existsSync(config)) {
    const json = ts.readConfigFile(config, fileText);
    if (json.error) problem(configName, 1, messages.invalidConfig + ' ' + message(json.error));
    else {
      const parsed = ts.parseJsonConfigFileContent(
        json.config,
        { ...ts.sys, readFile: fileText, readDirectory: () => [] },
        c.root,
        {},
        config,
      );
      for (const d of parsed.errors) if (d.code !== 18003) problem(configName, 1, message(d));
      Object.assign(options, parsed.options);
      // Apply config exclusions to compiler roots, not to the workspace
      // inventory. Explicit files and actual imports still participate.
      const sensitive = ts.sys.useCaseSensitiveFileNames;
      const key = (file) => (sensitive ? path.resolve(file) : path.resolve(file).toLowerCase());
      const explicit = new Set(parsed.fileNames.map(key));
      const excludes = Array.isArray(parsed.raw.exclude)
        ? parsed.raw.exclude.filter((item) => typeof item === 'string')
        : [];
      const pattern = ts.getFileMatcherPatterns(
        c.root,
        excludes,
        undefined,
        sensitive,
        c.root,
      ).excludePattern;
      if (pattern) {
        const match = new RegExp(pattern, sensitive ? '' : 'i');
        excluded = (file) => !explicit.has(key(file)) && match.test(file.split(path.sep).join('/'));
      }
    }
  }
  Object.assign(options, {
    noEmit: true,
    skipLibCheck: true,
    allowJs: true,
    checkJs: false,
    incremental: false,
    composite: false,
    jsx: options.jsx ?? ts.JsxEmit.Preserve,
    noResolve: false,
  });
  const host = ts.createCompilerHost(options, true);
  host.readFile = fileText;
  host.writeFile = () => {
    throw new Error(messages.noProjectWrites);
  };
  const roots = c.code.map(absolute).filter((file) => !excluded(file));
  const types = absolute('temp/declarations');
  if (fs.existsSync(types))
    for (const f of fs.readdirSync(types))
      if (f.endsWith('.d.ts') && !excluded(path.join(types, f))) roots.push(path.join(types, f));
  const program = ts.createProgram(roots, options, host);
  const check = program.getTypeChecker();
  const files = c.code
    .map((f) => {
      const sf = program.getSourceFile(absolute(f));
      if (!sf && excluded(absolute(f))) {
        byId.get(f).excluded = true;
        return null;
      }
      if (!sf) throw new Error(messages.compilerOpenFailed + ' ' + f);
      return sf;
    })
    .filter(Boolean);
  const names = new Map(files.map((sf) => [sf, rel(sf.fileName)]));
  const site = (n, anchor = n) => {
    const sf = n.getSourceFile();
    const start = sf.getLineAndCharacterOfPosition(n.getStart(sf));
    const token = sf.getLineAndCharacterOfPosition(anchor.getStart(sf));
    return {
      file: names.get(sf),
      line: start.line + 1,
      end: sf.getLineAndCharacterOfPosition(n.end).line + 1,
      at: token.line + 1,
      col: token.character,
      len: Math.min(180, anchor.end - anchor.getStart(sf)),
    };
  };
  const resolve = (s) => (s && s.flags & ts.SymbolFlags.Alias ? check.getAliasedSymbol(s) : s);
  const symbol = (n) => n && resolve(check.getSymbolAtLocation(n));
  const of = (n) => {
    const sym = symbol(n);
    return defs.get(n) || symbols.get(sym) || defs.get(sym?.valueDeclaration);
  };
  const callTarget = (n) => {
    const d = check.getResolvedSignature(n)?.declaration;
    // A selected overload signature carries types, but the executable
    // body belongs to a different declaration of the same symbol.
    if (
      d &&
      !d.body &&
      (ts.isMethodDeclaration(d) || ts.isFunctionDeclaration(d) || ts.isConstructorDeclaration(d))
    ) {
      const choices = ts.isConstructorDeclaration(d)
        ? d.parent.members.filter(ts.isConstructorDeclaration)
        : symbol(d.name)?.declarations;
      const bodies = choices?.filter((candidate) => candidate.body && defs.has(candidate));
      if (bodies?.length === 1) return defs.get(bodies[0]);
    }
    return defs.get(d) || of(n.expression);
  };
  const text = (n) => n?.getText().slice(0, 110) || '';
  const unbox = (n) => {
    while (n && (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)))
      n = n.expression;
    return n;
  };
  const literal = (n) => {
    if (!n) return;
    if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text;
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const value = check.getConstantValue(n);
      if (value !== undefined) return String(value);
    }
    const t = check.getTypeAtLocation(n);
    if (t.isLiteral()) return String(t.value);
  };
  const short = (n) => (ts.isPropertyAccessExpression(n) ? n.name : n);
  function describe(n) {
    if (ts.isClassLike(n)) return ['class', text(n.name) || 'default'];
    if (ts.isInterfaceDeclaration(n)) return ['interface', text(n.name)];
    if (ts.isEnumDeclaration(n)) return ['enum', text(n.name)];
    if (ts.isEnumMember(n)) return ['enumValue', text(n.name)];
    if (ts.isTypeAliasDeclaration(n)) return ['type', text(n.name)];
    if (ts.isPropertySignature(n)) return ['field', text(n.name)];
    if (ts.isMethodSignature(n)) return ['signature', text(n.name)];
    if (ts.isConstructorDeclaration(n)) return [n.body ? 'method' : 'signature', 'constructor'];
    if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && !n.body)
      return ['signature', text(n.name)];
    if (ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n))
      return ['method', (ts.isGetAccessor(n) ? 'get ' : ts.isSetAccessor(n) ? 'set ' : '') + text(n.name)];
    if (ts.isFunctionDeclaration(n)) return ['function', text(n.name) || 'default'];
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const p = n.parent;
      const named = ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p);
      return [
        named && !ts.isPropertyAssignment(p) ? 'function' : 'callback',
        text(n.name) ||
          text(p.name) ||
          (ts.isCallExpression(p) ? text(short(p.expression)) : messages.anonymous) +
            (' ' + messages.callback),
      ];
    }
    if (ts.isPropertyDeclaration(n) && !(n.initializer && ts.isFunctionLike(n.initializer)))
      return ['field', text(n.name)];
    if (
      ts.isVariableDeclaration(n) &&
      ts.isVariableStatement(n.parent.parent) &&
      ts.isSourceFile(n.parent.parent.parent) &&
      !(n.initializer && ts.isFunctionLike(n.initializer))
    )
      return ['field', text(n.name)];
  }
  function declare(n, owner, scope) {
    const desc = describe(n);
    if (desc) {
      const [kind, name] = desc;
      const anchor =
        n.name ||
        ((ts.isFunctionExpression(n) || ts.isArrowFunction(n)) && n.parent.name) ||
        n.getFirstToken() ||
        n;
      const pos = site(n, anchor);
      if (pos.at < pos.line) pos.line = pos.at;
      const base = owner + '#' + kind + ':' + name;
      let id = base;
      if (byId.has(id)) id += '@' + n.pos;
      add(id, kind, name, { owner, scope, ...pos });
      defs.set(n, id);
      const sym = symbol(anchor);
      if (sym && (n.name || anchor === n.parent.name)) symbols.set(sym, id);
      if (kind === 'class') {
        const file = names.get(n.getSourceFile());
        if (!classes.has(file)) classes.set(file, []);
        classes.get(file).push(id);
        const decorator = ts
          .getDecorators(n)
          ?.map((x) => x.expression)
          .find((e) => ts.isCallExpression(e) && text(short(e.expression)) === 'ccclass');
        byId.get(id).ccname = literal(decorator?.arguments[0]) || name;
      }
      if (byId.get(owner)?.kind === 'class') members.set(owner + '|' + name, id);
      if (kind === 'callback' && ts.isPropertyAssignment(n.parent)) {
        const type = check.getContextualType(n.parent.parent);
        const key = type?.getProperty(name);
        if (key) {
          if (!callbacks.has(key)) callbacks.set(key, []);
          callbacks.get(key).push(id);
        }
      }
      owner = id;
      scope = name;
    }
    ts.forEachChild(n, (x) => declare(x, owner, scope));
  }
  for (const sf of files) {
    const f = names.get(sf);
    const errors = program.getSyntacticDiagnostics(sf);
    if (errors.length) {
      problem(
        f,
        sf.getLineAndCharacterOfPosition(errors[0].start || 0).line + 1,
        messages.invalidSyntax + ' ' + message(errors[0]),
      );
      continue;
    }
    byId.get(f).end = sf.getLineAndCharacterOfPosition(sf.end).line + 1;
    if (/\.min\.[cm]?js$/.test(f)) {
      problem(f, 1, messages.minifiedScript, 'info');
      continue;
    }
    declare(sf, f, path.basename(f));
  }
  function channel(receiver, key, owner) {
    const loc = site(key, short(key));
    const recv = text(receiver);
    const prop =
      ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'node'
        ? receiver.expression
        : receiver;
    const field = of(prop);
    const keyDecl = symbol(key)?.valueDeclaration;
    const value = literal(key);
    const label = value ?? text(key);
    if (!label) return;
    const isButton = text(key).endsWith('Button.EventType.CLICK') || value === 'click';
    const recvSymbol = symbol(receiver);
    const globalBus =
      recvSymbol?.valueDeclaration &&
      ts.isClassLike(recvSymbol.valueDeclaration.parent) &&
      ts.getCombinedModifierFlags(recvSymbol.valueDeclaration) & ts.ModifierFlags.Static;
    const knownBus = globalBus && of(receiver);
    let bus = knownBus || field;
    if (!bus && ts.isIdentifier(receiver)) {
      const d = recvSymbol?.valueDeclaration;
      if (d && names.has(d.getSourceFile())) bus = names.get(d.getSourceFile()) + '@' + d.pos;
    }
    if (!bus) bus = owner + '@' + recv;
    const eventKey =
      value !== undefined
        ? typeof check.getTypeAtLocation(key).value + ':' + value
        : keyDecl && names.has(keyDecl.getSourceFile())
          ? names.get(keyDecl.getSourceFile()) + '@' + keyDecl.pos
          : owner + '@' + key.pos;
    const id = 'event:' + bus + ':' + eventKey;
    if (!byId.has(id)) {
      const def =
        keyDecl && names.has(keyDecl.getSourceFile()) ? site(keyDecl, keyDecl.name || keyDecl) : loc;
      add(id, 'event', isButton ? 'CLICK - ' + (byId.get(field)?.name || text(prop)) : label, {
        ...def,
        scope: recv,
        channel: recv,
        button: isButton,
      });
    }
    if (isButton && field) handlers.push({ field, event: id, site: loc });
    // A forEach iteration variable may stand for each serialized item of a button array.
    if (isButton && !field && ts.isIdentifier(prop)) {
      const fn = symbol(prop)?.valueDeclaration?.parent;
      const call = fn?.parent;
      if (
        fn?.parameters?.[0]?.name === symbol(prop)?.valueDeclaration?.name &&
        call &&
        ts.isCallExpression(call) &&
        ts.isPropertyAccessExpression(call.expression) &&
        call.expression.name.text === 'forEach'
      ) {
        const a = of(call.expression.expression);
        if (a) handlers.push({ field: a, event: id, site: loc, loop: true });
      }
    }
    return id;
  }
  function relate(n, owner) {
    owner = defs.get(n) || owner;
    const sf = n.getSourceFile(),
      f = names.get(sf);
    if (ts.isImportDeclaration(n) || (ts.isExportDeclaration(n) && n.moduleSpecifier)) {
      const target = symbol(n.moduleSpecifier)?.valueDeclaration;
      const file = names.get(target);
      if (file)
        edge(
          f,
          file,
          'import',
          site(n.moduleSpecifier),
          n.importClause?.isTypeOnly ? messages.type : messages.module,
        );
      else if (n.moduleSpecifier.text.startsWith('.') || n.moduleSpecifier.text.startsWith('db://assets/'))
        problem(f, site(n).line, messages.unresolvedImport + ' ' + n.moduleSpecifier.text);
    }
    if (ts.isHeritageClause(n))
      for (const t of n.types) {
        const id = of(t.expression);
        if (id) edge(owner, id, 'extends', site(t.expression));
      }
    if (ts.isIdentifier(n) && !ts.isDeclarationName(n)) {
      const access = n.parent;
      const accessors =
        ts.isPropertyAccessExpression(access) &&
        access.name === n &&
        symbol(n)?.declarations?.filter((d) => ts.isGetAccessor(d) || ts.isSetAccessor(d));
      if (accessors?.length) {
        const expr = access.parent;
        const assignment =
          ts.isBinaryExpression(expr) &&
          expr.left === access &&
          expr.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
          expr.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
        const update =
          (ts.isPrefixUnaryExpression(expr) || ts.isPostfixUnaryExpression(expr)) &&
          [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(expr.operator);
        for (const d of accessors) {
          const used = ts.isGetAccessor(d)
            ? !assignment || expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken
            : assignment || update;
          if (used && defs.has(d)) {
            const target = defs.get(d);
            c.refs.push({ target, site: site(n) });
            edge(owner, target, 'access', site(n));
          }
        }
        return;
      }
      const target = of(n);
      if (target) {
        c.refs.push({ target, site: site(n) });
        if (
          target !== owner &&
          ['enum', 'enumValue', 'type', 'interface', 'signature'].includes(byId.get(target).kind)
        )
          edge(owner, target, 'typeRef', site(n));
      }
    }
    if (ts.isVariableDeclaration(n) && text(n.name) === 'UIRegistry') {
      const obj = unbox(n.initializer);
      if (obj && ts.isObjectLiteralExpression(obj))
        for (const entry of obj.properties) {
          if (!ts.isPropertyAssignment(entry) || !ts.isObjectLiteralExpression(entry.initializer)) continue;
          const rec = Object.fromEntries(
            entry.initializer.properties
              .filter(ts.isPropertyAssignment)
              .map((x) => [text(x.name), literal(x.initializer)]),
          );
          if (rec.id && rec.comp) routes.push({ ...rec, site: site(entry.name) });
        }
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const expr = n.expression,
        name = text(short(expr)),
        args = n.arguments || [];
      const target = callTarget(n),
        loc = site(short(expr));
      const recv = ts.isPropertyAccessExpression(expr) ? expr.expression : undefined;
      const [key, handler] = args;
      const loading =
        ts.isCallExpression(n) &&
        key &&
        ts.isStringLiteralLike(key) &&
        (expr.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(expr) && name === 'require' && !target));
      if (loading) {
        const module = ts.resolveModuleName(key.text, sf.fileName, options, host).resolvedModule;
        const file = module && names.get(program.getSourceFile(module.resolvedFileName));
        if (file) edge(f, file, 'import', site(key), name);
        else if (key.text.startsWith('.')) problem(f, loc.line, messages.unresolvedImport + ' ' + key.text);
      }
      const subscription = recv && key && ['on', 'once', 'emit', 'dispatch', 'off'].includes(name);
      if (target && ['method', 'function', 'callback', 'class'].includes(byId.get(target)?.kind))
        edge(owner, target, 'call', loc);
      else if ((!target || byId.get(target)?.kind === 'signature') && !subscription && !loading) {
        const s = symbol(expr);
        if (callbacks.has(s)) {
          for (const cb of callbacks.get(s))
            edge(owner, cb, 'callback', loc, messages.callbackParameter + ' ' + name, true);
        } else if (target || !s || (s.valueDeclaration && ts.isParameter(s.valueDeclaration))) {
          c.stats.unresolved++;
          if (c.stats.unresolved <= 80) problem(f, loc.line, messages.unresolvedCall + ' ' + name, 'info');
        }
      }
      if (subscription) {
        const event = channel(recv, key, owner);
        if (event) {
          const emits = name === 'emit' || name === 'dispatch';
          edge(
            owner,
            event,
            emits ? 'emit' : name === 'off' ? 'off' : 'register',
            site(key, short(key)),
            name,
          );
          if (!emits && name !== 'off' && handler) {
            const fn = of(unbox(handler));
            if (fn && ['method', 'function', 'callback'].includes(byId.get(fn)?.kind))
              edge(event, fn, 'listen', site(handler, short(handler)), name, true);
            else problem(f, loc.line, messages.unresolvedListener + ' ' + text(handler), 'info');
          }
        }
      }
      if (name === 'open' && recv && key && text(recv).endsWith('.ui')) {
        const id = literal(key);
        if (id) buses.set(n, { id, owner, site: site(key, short(key)) });
      }
      if (name === 'instantiate' && key && of(key))
        edge(owner, of(key), 'instantiate', site(key, short(key)));
      for (const arg of args) {
        if (subscription && arg === handler) continue;
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))
          edge(owner, defs.get(arg), 'callback', site(arg.getFirstToken()), name, true);
        else if (ts.isIdentifier(arg) || ts.isPropertyAccessExpression(arg)) {
          const id = of(arg);
          if (
            id &&
            ['function', 'method', 'callback'].includes(byId.get(id)?.kind) &&
            !/^(get|set) /.test(byId.get(id).name)
          )
            edge(owner, id, 'callback', site(short(arg)), messages.passedTo + ' ' + name, true);
        }
      }
    }
    ts.forEachChild(n, (x) => relate(x, owner));
  }
  for (const sf of files)
    if (byId.get(names.get(sf)).end && !/\.min\.[cm]?js$/.test(names.get(sf))) relate(sf, names.get(sf));
  // G7-style configuration is a conditional route. Never describe this as an observed call.
  for (const route of buses.values()) {
    const records = routes.filter((r) => r.id === route.id);
    if (records.length !== 1) continue;
    const r = records[0];
    const matches = [...classes.values()].flat().filter((id) => byId.get(id).ccname === r.comp);
    if (matches.length !== 1) continue;
    const fn = members.get(matches[0] + '|onOpen');
    if (fn) edge(route.owner, fn, 'route', route.site, r.id, true);
    const prefab = c.bundles.get(r.bundle) + '/' + r.prefab + '.prefab';
    if (byId.has(prefab)) edge(route.owner, prefab, 'load', r.site, r.id, true);
  }
  return { classes, members, handlers };
}
module.exports = { indexScripts };
