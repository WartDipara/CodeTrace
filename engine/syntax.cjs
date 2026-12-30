'use strict';
const messages = require('./en.json');
const path = require('node:path');
// All grammar binaries ship locally. We keep compact source spans, never live WASM
// syntax nodes, between the declaration and cross-file resolution passes.
const { Parser, Language } = require('web-tree-sitter');
const { names, grammars } = require('./languages.cjs');
const { link } = require('./syntax-links.cjs');
const loaded = new Map();
let initialized;
async function parserFor(lang) {
  await (initialized ??= Parser.init());
  if (!loaded.has(lang))
    loaded.set(
      lang,
      Language.load(
        require.resolve('@repomix/tree-sitter-wasms/out/tree-sitter-' + grammars[lang] + '.wasm'),
      ),
    );
  const p = new Parser();
  p.setLanguage(await loaded.get(lang));
  return p;
}

const field = (node, k) => node?.childForFieldName(k);
const clean = (s) =>
  (s || '')
    .replace(/<[^<>]*>/g, '')
    .replace(/::|->|:/g, '.')
    .replace(/\s|\*|&|\?|\[\]/g, '')
    .replace(/^\.+|\.+$/g, '');
const tail = (s) => s.split('.').at(-1);
const join = (...s) => s.filter(Boolean).join('.');
const quoted = (s) => s?.match(/^["']([^"']+)["']$/)?.[1];
const lastName = (n) =>
  field(n, 'name') || field(n, 'field') || field(n, 'method') || field(n, 'attribute') || n;
const types = {
  class_declaration: 'class',
  struct_declaration: 'struct',
  record_declaration: 'class',
  class_definition: 'class',
  class_specifier: 'class',
  struct_specifier: 'struct',
  union_specifier: 'class',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
  enum_specifier: 'enum',
  enum_member_declaration: 'enumValue',
  enum_constant: 'enumValue',
  enumerator: 'enumValue',
  type_definition: 'type',
  alias_declaration: 'type',
  property_declaration: 'field',
};
const callTypes = new Set([
  'invocation_expression',
  'method_invocation',
  'call_expression',
  'function_call',
  'call',
  'object_creation_expression',
  'new_expression',
]);
const functionTypes = new Set([
  'function_definition',
  'function_declaration',
  'method_declaration',
  'constructor_declaration',
  'local_function_statement',
  'destructor_declaration',
  'compact_constructor_declaration',
]);
function location(file, n, token = n) {
  return {
    file,
    line: n.startPosition.row + 1,
    end: n.endPosition.row + 1,
    at: token.startPosition.row + 1,
    col: token.startPosition.column,
    len: Math.min(160, token.endIndex - token.startIndex),
  };
}
function cName(node) {
  let d = field(node, 'declarator'),
    params;
  while (d && field(d, 'declarator')) {
    if (d.type === 'function_declarator') params = field(d, 'parameters');
    d = field(d, 'declarator');
  }
  return { anchor: d, params };
}
function luaAssignment(n) {
  const a = n.parent?.parent;
  if (a?.type === 'assignment_statement') return a.namedChild(0)?.namedChild(0);
  if (n.parent?.type === 'field') return field(n.parent, 'name');
}
function describe(n, scope, doc) {
  const lang = doc.lang,
    native = lang === 'c' || lang === 'cpp';
  let kind = types[n.type],
    anchor = field(n, 'name'),
    params = field(n, 'parameters');
  if (kind) {
    if (native && n.type.endsWith('_specifier') && !field(n, 'body')) return;
    if (n.type === 'type_definition') anchor = field(n, 'declarator');
  } else if (functionTypes.has(n.type)) {
    if (native) ({ anchor, params } = cName(n));
    if (lang === 'lua' && !anchor) anchor = luaAssignment(n);
    kind =
      scope.inClass ||
      n.type.includes('method') ||
      n.type.includes('constructor') ||
      anchor?.text.match(/[:.]/)
        ? 'method'
        : 'function';
    if (['java', 'csharp'].includes(lang) && !field(n, 'body')) kind = 'signature';
  } else if (native && ['declaration', 'field_declaration'].includes(n.type)) {
    ({ anchor, params } = cName(n));
    if (!params) return;
    kind = 'signature';
  } else return;
  if (!anchor) return;
  const raw = clean(anchor.text);
  let prefix = scope.prefix;
  if (lang === 'lua' && n.type === 'function_definition' && n.parent?.type === 'field') {
    const table = n.parent.parent;
    const base = luaAssignment(table);
    if (base) prefix = join(prefix, base.text);
  }
  const name = tail(raw),
    full = join(prefix, raw);
  if (!name) return;
  const at = lastName(anchor),
    pos = location(doc.file, n, at);
  pos.line = Math.min(pos.line, pos.at);
  const id = doc.file + '#' + lang + ':' + n.startIndex + ':' + name;
  const container = full.split('.').slice(0, -1).join('.');
  const isType = ['interface', 'class', 'struct', 'enum'].includes(kind);
  const member = isType
    ? full
    : lang === 'lua' && raw.includes('.')
      ? container
      : scope.member || (native && raw.includes('.') ? container : '');
  const list = params?.namedChildren.filter((p) => p.type !== 'comment' && p.text !== 'void') || [];
  const parameters = new Set(list.filter((p) => p.type === 'identifier').map((p) => p.text));
  const fixed = params && !/(\.\.\.|=|\bparams\b)/.test(params.text) && lang !== 'python' && lang !== 'lua';
  const internal =
    n.children.some((x) => x.type === 'storage_class_specifier' && x.text === 'static') && !scope.inClass;
  return {
    name,
    full,
    id,
    kind,
    prefix: full,
    member,
    container,
    inClass: isType,
    scope: container || path.basename(doc.file),
    arity: fixed ? list.length : null,
    params: parameters,
    internal,
    parent: scope,
    variables: new Map(),
    ...pos,
  };
}
function imports(n, doc, scope) {
  const { lang, file } = doc;
  const save = (module, anchor, alias = '', symbol = '', wild = false) => {
    if (module)
      doc.imports.push({
        module,
        alias,
        symbol,
        wild,
        scope,
        staticImport: ['java', 'csharp'].includes(lang) && /\bstatic\s/.test(n.text),
        site: location(file, anchor),
      });
  };
  if (n.type === 'preproc_include') {
    const p = field(n, 'path');
    if (p) save(p.text.slice(1, -1), p);
  } else if (lang === 'python' && ['import_statement', 'import_from_statement'].includes(n.type)) {
    const mod = field(n, 'module_name');
    for (const item of n.namedChildren) {
      if (item.id === mod?.id || item.type === 'comment') continue;
      const name = field(item, 'name')?.text || item.text;
      const alias = field(item, 'alias')?.text || name;
      save(mod?.text || name, item, alias, mod ? name : '', name === '*');
    }
  } else if (lang === 'lua' && n.type === 'function_call' && field(n, 'name')?.text === 'require') {
    const str = field(n, 'arguments')?.namedChild(0);
    if (str) save(quoted(str.text), str, luaAssignment(n)?.text);
  } else if (lang === 'java' && n.type === 'import_declaration') {
    const value = n.text
      .replace(/^import\s+(?:static\s+)?/, '')
      .replace(/;$/, '')
      .trim();
    save(value.replace(/\.\*$/, ''), n, tail(value), '', value.endsWith('.*'));
  } else if (lang === 'csharp' && n.type === 'using_directive') {
    const entry = n.text
      .replace(/^(?:global\s+)?using\s+(?:static\s+)?/, '')
      .replace(/;$/, '')
      .trim()
      .split(/\s*=\s*/);
    save(entry.at(-1), n, entry.length > 1 ? entry[0] : '', '', entry.length === 1);
  }
}
function variables(n, scope, lang) {
  let name, type, value;
  if (
    [
      'parameter',
      'formal_parameter',
      'parameter_declaration',
      'typed_parameter',
      'typed_default_parameter',
    ].includes(n.type)
  ) {
    name = field(n, 'name') || field(n, 'declarator') || n.namedChild(0);
    type = field(n, 'type');
  } else if (n.type === 'variable_declarator') {
    name = field(n, 'name');
    type = field(n.parent, 'type');
    value = field(n, 'value') || n.namedChildren.find((x) => x.type === 'object_creation_expression');
  } else if (n.type === 'assignment' && lang === 'python') {
    name = field(n, 'left');
    value = field(n, 'right');
    type = field(n, 'type');
  } else if (['c', 'cpp'].includes(lang) && ['declaration', 'field_declaration'].includes(n.type)) {
    name = field(n, 'declarator');
    type = field(n, 'type');
    if (name?.type === 'function_declarator') return;
    if (name?.type === 'init_declarator') value = field(name, 'value');
    while (name && field(name, 'declarator')) name = field(name, 'declarator');
  }
  if (!name) return;
  const actual = field(value, 'type') || (value?.type === 'call' ? field(value, 'function') : null);
  const label = clean(actual?.text || type?.text);
  if (label) scope.variables.set(clean(name.text), label);
}
function call(n, scope, doc) {
  const ctor = ['object_creation_expression', 'new_expression'].includes(n.type);
  const fn = field(n, 'function') || field(n, 'name') || field(n, 'type');
  if (!fn) return;
  const site = lastName(fn);
  const recv = field(n, 'object') || field(fn, 'object') || field(fn, 'expression') || field(fn, 'argument');
  let expr = clean(fn.text);
  if (field(n, 'object')) expr = join(clean(recv.text), expr);
  if (recv?.type === 'object_creation_expression') expr = join(clean(field(recv, 'type')?.text), site.text);
  if (recv?.type === 'call' && field(recv, 'function'))
    expr = join(clean(field(recv, 'function').text), site.text);
  const name = tail(expr);
  if (!name || (doc.lang === 'lua' && name === 'require')) return;
  const arity = field(n, 'arguments')?.namedChildren.filter((a) => a.type !== 'comment').length;
  doc.calls.push({ name, expr, scope, ctor, arity, site: location(doc.file, site) });
}
function collect(doc, tree, info) {
  const { file } = doc;
  const node = tree.rootNode;
  const named = node.namedChildren;
  const pack = named.find(
    (n) => n.type === 'package_declaration' || n.type === 'file_scoped_namespace_declaration',
  );
  const prefix = (field(pack, 'name') || pack?.namedChildren.at(-1))?.text || '';
  doc.package = prefix;
  doc.root = { id: file, prefix, variables: new Map(), member: '' };
  if (doc.lang === 'lua')
    doc.exported = named
      .find((n) => n.type === 'return_statement')
      ?.namedChild(0)
      ?.namedChild(0)?.text;
  const stack = [[node, doc.root]];
  while (stack.length) {
    let [n, scope] = stack.pop();
    if (n.isError || n.isMissing) continue;
    if (n.type === 'namespace_definition' || n.type === 'namespace_declaration') {
      scope = { ...scope, prefix: join(scope.prefix, clean(field(n, 'name')?.text)) };
    }
    const d = describe(n, scope, doc);
    if (d) {
      const { id, kind, name, line, end, at, col, len } = d;
      info.nodes.push({ id, kind, name, line, end, at, col, len, file, owner: scope.id, scope: d.scope });
      doc.defs.push(d);
      scope = d;
      if (d.inClass) {
        for (const base of n.namedChildren.filter(
          (x) =>
            [
              'base_class_clause',
              'base_list',
              'superclass',
              'super_interfaces',
              'extends_interfaces',
            ].includes(x.type) || x.id === field(n, 'superclasses')?.id,
        )) {
          for (const part of base.namedChildren) {
            for (const type of part.type === 'type_list' ? part.namedChildren : [part])
              if (type.type !== 'access_specifier')
                doc.bases.push({ expr: clean(type.text), scope: d, site: location(file, type) });
          }
        }
      }
    }
    imports(n, doc, scope);
    variables(n, scope, doc.lang);
    if (doc.lang === 'java' && n.type === 'type_identifier') {
      const parent = n.parent;
      // Signatures, fields, locals and generic arguments are type uses.
      // Constructors and inheritance are already emitted separately.
      if (
        [
          'formal_parameter',
          'spread_parameter',
          'method_declaration',
          'field_declaration',
          'local_variable_declaration',
          'type_arguments',
          'array_type',
          'cast_expression',
          'instanceof_expression',
        ].includes(parent.type)
      ) {
        doc.bases.push({ typeUse: true, expr: n.text, scope, site: location(file, n) });
      }
    }
    if (callTypes.has(n.type)) call(n, scope, doc);
    const children = n.namedChildren;
    for (let j = children.length - 1; j >= 0; j--) stack.push([children[j], scope]);
  }
  if (node.hasError) {
    const bad = node.descendantsOfType('ERROR')[0];
    info.issues.push({
      file,
      line: (bad?.startPosition.row || 0) + 1,
      level: 'warning',
      message: names[doc.lang] + (' ' + messages.incompleteSyntax),
    });
  }
}

async function analyzeSyntax(info, langs, progress) {
  const docs = [];
  for (const lang of Object.keys(grammars)) {
    const files = Array.from(langs).filter(([, l]) => l === lang);
    if (!files.length) continue;
    progress(messages.parsing + ' ' + names[lang] + ' - ' + messages.fileCount + ' (' + files.length + ')');
    const parser = await parserFor(lang);
    try {
      for (const [file] of files) {
        const doc = { file, lang, defs: [], imports: [], calls: [], bases: [] };
        const tree = parser.parse(info.sources[file]);
        if (!tree) throw new Error(messages.parseFailed + ' ' + file);
        try {
          collect(doc, tree, info);
          docs.push(doc);
        } finally {
          tree.delete();
        }
      }
    } finally {
      parser.delete();
    }
  }
  if (docs.length) link(docs, info);
}
module.exports = { analyzeSyntax };
